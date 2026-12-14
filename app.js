/* 8CH-PMU 手机控制页逻辑
 * 与 ESP8266 自编固件通信（均为同源 GET，规避手机对无 body POST 的解析差异）：
 *   GET /api/status、/api/relay/<ch>/on|off、/api/start、/api/stop、/api/mode/<1-8>
 * 所有请求同源（页面由 ESP 自身服务），无需跨域处理。
 *
 * 双语(i18n)：顶栏 中/EN 切换，选择存 localStorage，首次访问跟随浏览器语言。
 * 模式名英文与下位机 LCD 官方英文完全一致（ui_menu.c: Normal/Meeting/Music/Cinema/
 * User One..Four）。
 */
(function () {
  'use strict';

  var CH_COUNT = 8;
  /* ★ 2026-12-10: 固定周期已废弃, 改为自适应(POLL_SLOW / POLL_FAST, 见文件后部 pollLoop)。
     固定周期解决不了"跳路": 两级串联采样(ESP 拉 GD32 + H5 拉 ESP)叠加后, 通道间隔
     约 0.75~1 秒时每次采样必然跨过一路。现在靠 GD32 主动上报 "WCHG" 让 ESP 缓存
     永远最新, H5 只做高频取值, 不做插值推算。 */
  /* 本机身份(/api/device)的重拉周期: 比状态轮询慢得多。
     为什么需要: 两个变化必须"自己"反映到页面, 不能要求用户手动刷新 ——
       ① STA 中途连上/断开路由器(决定「切换设备」显隐);
       ② 在上位机改了设备名(标题与设备卡都要跟着变)。
     30s 足够及时, 且对 ESP 的 HTTP 单连接负担可忽略。 */
  var DEV_POLL_MS = 30000;

  // ---- 双语词典 ----
  var I18N = {
    zh: {
      appTitle: '8CH-PMU 控制',
      hLiveStatus: '实时状态',
      lblVoltage: '电压',
      lblCurrent: '电流',
      hSeqStart: '机器时序启动',
      hModes: '模式（内置时序）',
      hChannels: '继电器通道',
      allOn: '全部开启',
      allOff: '全部关闭',
      on: '开', off: '关',
      btnOn: '开启', btnOff: '关闭',
      connecting: '连接中…',
      connected: '已连接 · 客户端 %d',
      connFail: '连接失败',
      reconnecting: '重连中…',
      switchedLocal: '目标设备不可达，已切回本机',
      meterReady: '计量就绪',
      meterNotReady: '计量未就绪',
      seqRunning: '时序运行中',
      seqHintDefault: '点击启动顺序上电',
      seqHintMode: '将按「%s」时序启动',
      channel: '通道 %d',
      start: '启动', stop: '停止',
      toastAllOn: '已全部开启',
      toastAllOff: '已全部关闭',
      toastChOpFail: '通道 %d 操作失败',
      toastChComFail: '通道 %d 通信失败',
      toastSelected: '已选中 %s',
      toastModeFail: '模式选择失败',
      toastSeqStart: '已启动时序',
      toastSeqStop: '已停止时序',
      toastSeqOpFail: '操作时序失败',
      toastComFail: '通信失败',
      ovpAlarm: '过压报警',
      uvpAlarm: '欠压报警',
      voltAlarm: '电压报警',
      hDevice: '当前设备',
      devSwitch: '切换设备',
      devSaved: '已保存的设备',
      devAddPh: '输入设备地址，如 192.168.1.23',
      devAdd: '添加',
      devUse: '使用',
      devCur: '当前',
      devDel: '删除',
      devNames: '设备名',
      devSsid: 'Wi-Fi',
      devSta: 'STA',
      devAp: '热点',
      devNotConn: '未连路由器',
      devQueryFail: '本机地址获取失败',
      devAdded: '已添加设备',
      devAddDup: '该设备已在列表中',
      devAddBad: '设备地址格式不对',
      devSwitched: '已切换到 %s',
      devSelf: '本机',
      devUnnamed: '未命名',
      devListEmpty: '暂无其它设备。用「添加」填入另一台设备的 IP（在同网段时可在其页面上查看）。',
      devQueryTitle: '当前正在控制的设备',
      devScan: '查找设备',
      devScanStop: '停止查找',
      devScanning: '查找中… %d/%d',
      devScanFound: '发现 %d 台设备',
      devScanNone: '未发现其它设备',
      devScanNoIp: '当前不是数字 IP 地址，无法自动查找（请用「添加」手填）',
      devScanHint: '点「查找设备」自动扫描本网段（%s*），需手机与设备在同一路由器下',
      devSwitchHintAp: '当前为热点连接，只显示当前设备',
      devSwitchHintNoSta: '本机未接入路由器，只显示当前设备'
    },    en: {
      appTitle: '8CH-PMU Control',
      hLiveStatus: 'Live Status',
      lblVoltage: 'Voltage',
      lblCurrent: 'Current',
      hSeqStart: 'Power Sequence',
      hModes: 'Modes (built-in)',
      hChannels: 'Relay Channels',
      allOn: 'All On',
      allOff: 'All Off',
      on: 'ON', off: 'OFF',
      btnOn: 'Turn On', btnOff: 'Turn Off',
      connecting: 'Connecting…',
      connected: 'Connected · clients %d',
      connFail: 'Connection failed',
      reconnecting: 'Reconnecting…',
      switchedLocal: 'Target unreachable, switched to this device',
      meterReady: 'Meter ready',
      meterNotReady: 'Meter not ready',
      seqRunning: 'Sequence running',
      seqHintDefault: 'Tap to power on in sequence',
      seqHintMode: 'Will start with %s sequence',
      channel: 'Channel %d',
      start: 'Start', stop: 'Stop',
      toastAllOn: 'All channels on',
      toastAllOff: 'All channels off',
      toastChOpFail: 'Channel %d failed',
      toastChComFail: 'Channel %d comms failed',
      toastSelected: 'Selected %s',
      toastModeFail: 'Mode select failed',
      toastSeqStart: 'Sequence started',
      toastSeqStop: 'Sequence stopped',
      toastSeqOpFail: 'Sequence op failed',
      toastComFail: 'Comms failed',
      ovpAlarm: 'Over-voltage',
      uvpAlarm: 'Under-voltage',
      voltAlarm: 'Voltage alarm',
      hDevice: 'Current Device',
      devSwitch: 'Switch',
      devSaved: 'Saved devices',
      devAddPh: 'Device address, e.g. 192.168.1.23',
      devAdd: 'Add',
      devUse: 'Use',
      devCur: 'Current',
      devDel: 'Del',
      devNames: 'Name',
      devSsid: 'Wi-Fi',
      devSta: 'STA',
      devAp: 'AP',
      devNotConn: 'not connected',
      devQueryFail: 'Cannot read local address',
      devAdded: 'Device added',
      devAddDup: 'Already in the list',
      devAddBad: 'Invalid device address',
      devSwitched: 'Switched to %s',
      devSelf: 'This device',
      devUnnamed: 'unnamed',
      devListEmpty: 'No other devices. Use Add and enter another unit\u2019s IP (visible on its own page when on the same LAN).',
      devQueryTitle: 'Device currently under control',
      devScan: 'Find devices',
      devScanStop: 'Stop',
      devScanning: 'Scanning\u2026 %d/%d',
      devScanFound: 'Found %d device(s)',
      devScanNone: 'No other devices found',
      devScanNoIp: 'Not on a numeric IP address, cannot auto-scan (use Add instead)',
      devScanHint: 'Tap Find devices to scan this subnet (%s*); phone and devices must share the same router',
      devSwitchHintAp: 'Connected via hotspot — showing current device only',
      devSwitchHintNoSta: 'This unit is not connected to a router — current device only'
    }
  };

  // 模式名称：与下位机 LCD「模式管理（一）/（二）」页面完全一致
  // (ui_menu.c: mode1_items / mode2_items)。用户模式带空格("用户模式 一")，
  // 与模式管理二页面显示完全相同；英文用 LCD 官方英文。
  var MODE_NAMES = {
    zh: [
      '通用模式', '会议模式', '音乐模式', '影院模式',
      '用户模式 一', '用户模式 二', '用户模式 三', '用户模式 四'
    ],
    en: [
      'Normal', 'Meeting', 'Music', 'Cinema',
      'User One', 'User Two', 'User Three', 'User Four'
    ]
  };

  // 语言：localStorage 优先；否则跟随浏览器语言（en 开头→英文，否则中文）。
  var lang = (function () {
    /* ★ 2026-12-09: URL 参数 ?lang= 优先。
       跨源跳转时 localStorage 不共享(github.io → 192.168.x.x), 在选择层里切的语言
       到了设备页面就丢了, 所以跳转时把语言带在 URL 上。读进来后顺便写回本源的
       localStorage, 之后在本页面内切页/刷新都还记得。 */
    var m = /[?&]lang=(zh|en)/.exec(location.search);
    if (m) {
      try { localStorage.setItem('pmu_lang', m[1]); } catch (e) {}
      return m[1];
    }
    var saved = null;
    try { saved = localStorage.getItem('pmu_lang'); } catch (e) {}
    if (saved === 'zh' || saved === 'en') return saved;
    var nav = (navigator.language || navigator.userLanguage || 'zh').toLowerCase();
    return nav.indexOf('en') === 0 ? 'en' : 'zh';
  })();

  function T(key) {
    var t = (I18N[lang] && I18N[lang][key] != null) ? I18N[lang][key] : I18N.zh[key];
    if (t == null) return key;
    var args = Array.prototype.slice.call(arguments, 1);
    return t.replace(/%[sd]/g, function () { return args.length ? args.shift() : ''; });
  }

  function setText(id, txt) { var el = $(id); if (el) el.textContent = txt; }

  /* ============================================================
   *  按当前语言取设备显示名 (2026-10-08 新增, 双设备名)
   *
   *  背景: 设备名由用户在【上位机】设置, 现在支持中/英两个名字
   *        (固件 EEPROM 存 name 与 name_en 两块, /api/device 一并返回)。
   *  规则: 当前语言是 en ⇒ 优先 name_en; 取不到回落 name; 再取不到回落 id。
   *        当前语言是 zh ⇒ 优先 name; 取不到回落 name_en; 再取不到回落 id。
   *  ⚠️ 【交叉回落】是刻意的: 用户可能只填了一个语言的名字。若只填了中文名,
   *     英文界面下显示 PMU-A1B2C3 反而不如显示那个中文名 —— 至少认得出来。
   *  入参可为本机身份对象(selfDev)或设备簿条目(都是 {name,name_en,id} 形状)。
   * ============================================================ */
  function devNameOf(d) {
    if (!d) return '';
    var primary = (lang === 'en') ? d.name_en : d.name;
    var fallback = (lang === 'en') ? d.name : d.name_en;
    if (primary && primary !== d.id) return primary;
    if (fallback && fallback !== d.id) return fallback;
    return d.id || d.name || '';
  }

  var relayState = new Array(CH_COUNT).fill(0); // 0/1，按通道（1-8）
  var relayLocalTs = new Array(CH_COUNT).fill(0); // 每通道本地乐观写入时间戳(ms)：服务器状态跟上前，refresh 不回写该通道（消除“绿→灰→绿”闪变）
  var runState = false;                         // 机器时序运行状态
  var runLocalTs = 0;                            // 本地运行态乐观写入时间戳(ms)
  var selectedMode = 0;                         // 选中的模式(1-8)，0=未选；由 /api/status.mode 同步
  var modeLocalTs = 0;                           // 本地模式乐观写入时间戳(ms)
  var busy = false;                             // 命令在途锁：避免快按叠加 + 轮询抢桥
  var SETTLE_MS = 3000;                         // 乐观写入后最多信任本地这么久；服务器值一旦匹配即提前释放

  /* ===== 状态刷新节奏(2026-12-11 定案: 不做前端动画) =====
     曾经试过"插值动画"(把 1 秒的采样台阶铺成逐路)。问题: 动画是**推算**出来的,
     一旦推算节奏与真实错开, 就变成"按钮和继电器完全不同步" —— 比跳路更糟。
     现在改成**只显示真实状态**:
       · GD32 掩码一变就主动上报 "WCHG <mask>"(drv_seq.c);
       · ESP 收到立刻写缓存(parseStatus 旁路), 不等 STATUS 轮询;
       · H5 用 250ms 高频取 /api/status —— 拿到什么就画什么, 不做任何插值。
     延迟 = GD32 上报(即时) + ESP 缓存(即时) + H5 轮询(≤250ms)。 */
  var POLL_SLOW = 1500;      // 常态轮询周期
  var POLL_FAST = 300;       // 启停动作期间轮询周期(250 太密, 会和 ESP 单连接抢)
  var pollTimer = null;
  var pollFailAt = 0;        // 首次轮询失败的时刻(0=当前正常), 按持续时间分档提示
  var seqFastUntil = 0;      // 快速轮询窗口截止时刻; 0 = 不在加速

  var alarmActive = false;                       // 当前是否处于电压报警（边沿检测用）
  var alarmOsc = null, alarmGain = null, alarmBeepTimer = null, alarmVibTimer = null;
  var audioCtx = null;

  // ---- DOM ----
  var $ = function (id) { return document.getElementById(id); };
  var relayGrid = $('relayGrid');
  var sceneGrid = $('sceneGrid');
  var startBtn = $('startBtn');
  var startHint = $('startHint');
  var toastEl = $('toast');
  var toastTimer = null;
  var langBtn = $('langBtn');

  function toast(msg, isErr) {
    toastEl.textContent = msg;
    toastEl.className = 'toast show' + (isErr ? ' err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.className = 'toast'; }, 1800);
  }

  function fmt(num, div) {
    // num 为整数 ×div（如电压 ×10）→ 显示一位小数
    if (num === null || num === undefined || isNaN(num)) return '--';
    return (num / div).toFixed(1);
  }

  // ---- 生成继电器卡片 ----
  function buildRelays() {
    var html = '';
    for (var i = 0; i < CH_COUNT; i++) {
      var ch = i + 1;
      html +=
        '<div class="relay" data-ch="' + ch + '" id="relay-' + ch + '">' +
          '<div class="r-head">' +
            '<span class="r-name">' + T('channel', ch) + '</span>' +
            '<span class="r-state" id="rstate-' + ch + '">关</span>' +
          '</div>' +
          '<button class="r-btn" data-ch="' + ch + '">开启</button>' +
        '</div>';
    }
    relayGrid.innerHTML = html;

    var btns = relayGrid.querySelectorAll('.r-btn');
    btns.forEach(function (b) {
      b.addEventListener('click', function () {
        var ch = parseInt(b.getAttribute('data-ch'), 10);
        toggleRelay(ch);
      });
    });
  }

  function renderRelays() {
    for (var i = 0; i < CH_COUNT; i++) {
      var ch = i + 1;
      var on = relayState[i] === 1;
      var card = $('relay-' + ch);
      var st = $('rstate-' + ch);
      var btn = card.querySelector('.r-btn');
      card.className = 'relay' + (on ? ' on' : '');
      st.textContent = on ? T('on') : T('off');
      btn.textContent = on ? T('btnOff') : T('btnOn');
    }
  }

  // ---- 生成模式按钮；点按 = 选中设备内置时序模式 i（仅装载，不运行）----
  function buildScenes() {
    if (!sceneGrid) return;
    var html = '';
    for (var i = 1; i <= 8; i++) {
      html += '<button class="scene" data-idx="' + i + '">' + MODE_NAMES[lang][i - 1] + '</button>';
    }
    sceneGrid.innerHTML = html;
    var btns = sceneGrid.querySelectorAll('.scene');
    btns.forEach(function (b) {
      var idx = parseInt(b.getAttribute('data-idx'), 10);
      b.addEventListener('click', function () { applyMode(idx); });
    });
  }

  // 选中的模式按钮变绿（.selected），其余还原；纯本地视觉态。
  function renderScenes() {
    if (!sceneGrid) return;
    var btns = sceneGrid.querySelectorAll('.scene');
    btns.forEach(function (b) {
      var idx = parseInt(b.getAttribute('data-idx'), 10);
      b.className = 'scene' + (idx === selectedMode ? ' selected' : '');
    });
  }

  // 统一鼠标/触摸的长按（>500ms 触发 onLong，并吞掉随后的 click）
  function bindLongPress(el, onClick, onLong) {
    var timer = null, longed = false;
    var startT = function () { longed = false; timer = setTimeout(function () { longed = true; onLong(); }, 500); };
    var cancel = function () { if (timer) { clearTimeout(timer); timer = null; } };
    el.addEventListener('pointerdown', startT);
    el.addEventListener('pointerup', cancel);
    el.addEventListener('pointerleave', cancel);
    el.addEventListener('pointercancel', cancel);
    el.addEventListener('click', function (e) {
      if (longed) { e.preventDefault(); longed = false; return; }
      onClick();
    });
  }

  function renderMeters(s) {
    if (s.metering) {
      $('mV').textContent = fmt(s.v, 10);
      $('mIA').textContent = fmt(s.ia, 100);
      setText('meterReady', T('meterReady'));
      $('meterReady').style.color = 'var(--sub)';
    } else {
      $('mV').textContent = '--';
      $('mIA').textContent = '--';
      setText('meterReady', T('meterNotReady'));
      $('meterReady').style.color = 'var(--warn)';
    }
    renderAlarm(s);
  }

  function setLink(ok, text) {
    var dot = $('linkDot');
    dot.className = 'dot' + (ok ? ' ok' : (text === T('connFail') ? ' err' : ''));
    setText('linkText', text);
  }

  /* ---- 电压报警：手机端同步蜂鸣 + 震动 ----
   * 下位机硬件蜂鸣器以 250ms 通/断脉冲报警；此处用 Web Audio 方波以相同节奏
   * (250ms on/off) 在手机上复现，并在支持的设备上调用 Vibration API，使手机
   * 与设备“同时、同节奏”报警。音频上下文需用户手势解锁(iOS/部分安卓限制)。 */
  function ensureAudio() {
    if (!audioCtx) {
      try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); }
      catch (e) { audioCtx = null; }
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(function () {});
    }
  }

  function alarmBeepOn() {
    if (!audioCtx) return;
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(function () {});
    try {
      alarmOsc = audioCtx.createOscillator();
      alarmGain = audioCtx.createGain();
      alarmOsc.type = 'square';
      alarmOsc.frequency.value = 880;            // 880Hz 警示音
      alarmGain.gain.value = 0.25;
      alarmOsc.connect(alarmGain).connect(audioCtx.destination);
      alarmOsc.start();
    } catch (e) { alarmOsc = null; }
  }

  function alarmBeepOff() {
    if (alarmOsc) { try { alarmOsc.stop(); } catch (e) {} alarmOsc = null; alarmGain = null; }
  }

  function startAlarmSound() {
    ensureAudio();
    if (!audioCtx) return;
    alarmBeepOff();
    alarmBeepOn();
    alarmBeepTimer = setInterval(function () {
      if (alarmOsc) alarmBeepOff(); else alarmBeepOn();
    }, 250);                                    // 250ms 通/断，与下位机硬件蜂鸣器同节奏
    if (navigator.vibrate) {
      navigator.vibrate([200, 100, 200, 100, 200, 400]);
      alarmVibTimer = setInterval(function () {
        if (navigator.vibrate) navigator.vibrate([200, 100, 200, 100, 200, 400]);
      }, 1500);
    }
  }

  function stopAlarmSound() {
    alarmBeepOff();
    if (alarmBeepTimer) { clearInterval(alarmBeepTimer); alarmBeepTimer = null; }
    if (alarmVibTimer)  { clearInterval(alarmVibTimer);  alarmVibTimer = null; }
    if (navigator.vibrate) navigator.vibrate(0);
  }

  function renderAlarm(s) {
    var mV = $('mV');
    var banner = $('alarmBanner');
    if (mV) {
      if (s.alarm) {
        /* 按 B= 位与下位机同相位闪动：亮相红、暗相灰 */
        mV.className = 'm-val alarm' + (s.blink ? '' : ' blink-off');
      } else {
        mV.className = 'm-val';
      }
    }
    if (banner) {
      if (s.alarm) {
        banner.textContent = (s.fault === 1) ? '⚠ ' + T('ovpAlarm')
                          : (s.fault === 2) ? '⚠ ' + T('uvpAlarm')
                          : '⚠ ' + T('voltAlarm');
      } else {
        banner.textContent = '';
      }
    }
  }

  /* 首次用户手势解锁音频上下文（移动端必要） */
  function unlockAudioOnce() {
    ensureAudio();
    document.removeEventListener('pointerdown', unlockAudioOnce);
    document.removeEventListener('touchstart', unlockAudioOnce);
  }
  document.addEventListener('pointerdown', unlockAudioOnce);
  document.addEventListener('touchstart', unlockAudioOnce);

  // ---- API ----
  // 这些请求都没有请求体，不发送 Content-Type，避免手机浏览器触发
  // "Expect: 100-continue" 导致请求挂起 / 报“通讯失败”。
  // 单次静默重试：吸收 ESP 桥瞬断/连接复用导致的偶发失败(快按不再报通讯失败)
  //
  // ★设备切换(2026-09-29): 所有控制请求都发往 apiBase。
  //   默认 "" = 本页来源设备(同源)。选中列表里另一台设备后, apiBase 变成
  //   "http://<该设备IP>", 于是控制打到那台机器 —— 这就是"选中对应设备, 对
  //   相应设备控制"。ESP 侧已回 Access-Control-Allow-Origin:*(见 addStdHeaders),
  //   故跨设备 GET 不被浏览器 CORS 拦截。
  var apiBase = '';
  function apiUrl(path) { return apiBase + path; }

  /* ============================================================
   *  云端模式 (MQTT over WSS, 2026-12-03)
   *
   *  为什么只改这一层: 所有数据访问都收敛在下面的 api() 一个函数里(见上),
   *  所以只要让 api() 在云端模式下改走 MQTT, 上层的渲染 / 中英双语 / 模式页 /
   *  电压报警 全部原样复用, 不需要第二套页面。
   *
   *  工作方式:
   *    · 订阅 {prefix}/{devId}/state —— 设备主动上报, 比轮询更快也更省流量
   *    · 控制类请求翻成行协议命令, publish 到 {prefix}/{devId}/cmd
   *    · api('/api/status') 直接返回最近一次 state 的缓存, 不等网络往返
   *
   *  ⚠️ clientId 必须每端唯一: MQTT 同 clientId 会踢掉先连的那个。
   *     若与设备的 PMU-XXXXXX 撞车, 会反复互踢, 表现为"连上就掉"。
   * ============================================================ */
  var CLOUD_KEY = 'pmu_cloud';
  /* ★ 2026-12-09: 服务器地址 / 用户名 / 密码 **对所有设备固定**, 界面上不再让用户填,
     只保留"设备 ID"一个输入框(手动输或扫码自填)。客户换机器时不用记密码。
     ⚠ 用户名/密码必须与 EMQX 里配置的一致, 否则连不上 —— 下面两行按实际填写。
     ⚠ 这三个值会随页面源码公开, 所以 EMQX 那边务必配 ACL: 即使共用账号,
       也要限制每个 clientid 只能读写自己 topic 下的内容, 否则一台能控全场。 */
  var CLOUD_HOST = 'wss://bba051be.ala.cn-shenzhen.emqxsl.cn:8084/mqtt';
  /* ★ 2026-12-10 用户确认的规则:
       · 用户名 = 设备 ID(PMU-XXXXXX), 每台不同 —— 所以 CLOUD_USER 留空, 代码里用 dev 兜底;
       · 密码 = 所有设备统一, 写死在下面。
     ⚠ 密码随源码公开, EMQX 侧必须用 ACL 限制: clientid 只能读写自己的 topic,
       否则知道密码的人可以控制任意设备。 */
  var CLOUD_USER = '';              /* 空 = 用设备 ID 当用户名 */
  var CLOUD_PASS = '8CHPMU1111';    /* 所有设备统一 */
  /* ★ 默认 broker 地址: 所有设备共用同一朵云, 用户既不知道也不需要填。
     只在首次打开时作为默认值填入输入框, 用户仍可改(换云/换区域)。
     **换云只改这一行。** */
  var CLOUD_DEFAULT_WSS = 'wss://bba051be.ala.cn-shenzhen.emqxsl.cn:8084/mqtt';
  var cloud = {
    on: false, cli: null, rid: 0,
    status: null, devId: '', tState: '', tCmd: ''
  };

  function cloudIsLocalHost(h) {
    h = h || '';
    if (h === '') return true;                                  // file:// 打开
    if (/^(localhost|127\.)/.test(h)) return true;
    /* ★ 2026-12-11: 改成"任何 IPv4 字面量都算本地直连"。
       原来只认 192.168./10./172.16-31 三段(RFC1918), 用户换路由器/改网关后如果
       落在别的网段(例如 192.169.x 或运营商级 NAT 100.64.x), 会被误判成"云端",
       于是 H5 去连 MQTT 而设备根本没上云 —— 表现就是"连接失败且不恢复"。
       用 IP 打开页面, 本质就是直连这台设备, 与网段无关。 */
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return true;
    if (/\.local$/i.test(h)) return true;
    return false;
  }

  /* 从设备局域网打开 = 本地(原 HTTP 直连, 延迟最低); 从公网站点打开 = 云端。
     URL 可强制: ?cloud=1 强制云端 / ?cloud=0 强制本地 */
  function cloudWanted() {
    if (/[?&]cloud=0/.test(location.search)) return false;
    if (/[?&]cloud=1/.test(location.search)) return true;
    return !cloudIsLocalHost(location.hostname);
  }

  function cloudLoadCfg() {
    var c;
    try { c = JSON.parse(localStorage.getItem(CLOUD_KEY) || '{}') || {}; }
    catch (e) { c = {}; }
    /* ★ 2026-12-07: 支持扫码带入设备 ID。
       LCD「系统信息(二)」右码就是 https://<站点>/h5/?dev=PMU-XXXXXX,
       扫完自动填好设备 ID, 用户只需输一次密码。
       ⚠ 密码**绝不能**放进二维码 —— 那等于把凭据印在机器上, 谁扫到谁能控。
         设备 ID 是公开标识(和 MAC 差不多), 放二维码里没有安全问题。 */
    var m = /[?&]dev=([A-Za-z0-9._-]+)/.exec(location.search);
    if (m) {
      var d = decodeURIComponent(m[1]).toUpperCase();
      if (d && d !== c.dev) {
        c.dev = d;
        c.pass = c.pass || '';        // 换了设备 → 旧密码不再适用, 留空让用户重输
        cloudSaveCfg(c);
      }
    }
    /* ★ 2026-12-09: 二维码里还带了局域网 IP(&lan=192.168.0.103)。
       有了它, 第一次扫码就能"先试本地", 不用先绕云端一趟。
       (QR 已升级到 v4/78 字节, 才装得下这个参数。) */
    var m2 = /[?&]l(?:an)?=([0-9]{1,3}(?:\.[0-9]{1,3}){3})/.exec(location.search);
    if (m2) {
      var lan = m2[1];
      if (/^\d{1,3}(\.\d{1,3}){3}$/.test(lan)) {
        c.lan = lan;
        try { localStorage.setItem('lan_ip_' + (c.dev || ''), lan); } catch (e) {}
        cloudSaveCfg(c);
      }
    }
    /* ★ 2026-12-09: 服务器固定用常量; 用户名默认取设备 ID(EMQX 那边就是按设备 ID 建的账号),
       密码统一用常量。CLOUD_USER 非空时可强制覆盖(特殊账号)。 */
    c.host = CLOUD_HOST;
    c.user = CLOUD_USER || (c.dev || '');
    c.pass = CLOUD_PASS || c.pass || '';
    return c;
  }
  function cloudSaveCfg(c) {
    try { localStorage.setItem(CLOUD_KEY, JSON.stringify(c)); } catch (e) {}
  }
  function cloudStatus(txt) { setText('cStatus', txt || ''); }

  /* 多源回退加载 mqtt.js。
     ★ 本地优先: 云端部署时 mqtt.min.js 与 index.html 同目录, 完全不依赖外网 CDN。
       国内访问 jsdelivr 经常不通(实测第一次就挂了), 单源必翻车。
     ESP 上没有这个文件, 会 404 然后自动回退 —— 但局域网模式根本不会走到这里。 */
  function cloudLoadLib(cb) {
    if (window.mqtt) { cb(null); return; }
    var srcs = [
      'mqtt.min.js',
      'https://unpkg.com/mqtt@5.10.1/dist/mqtt.min.js',
      'https://cdn.jsdelivr.net/npm/mqtt@5.10.1/dist/mqtt.min.js'
    ];
    var i = 0;
    function next() {
      if (i >= srcs.length) { cb(new Error('mqtt.js 加载失败')); return; }
      var s = document.createElement('script');
      s.src = srcs[i++];
      s.onload = function () { if (window.mqtt) { cb(null); } else { next(); } };
      s.onerror = function () { next(); };
      document.head.appendChild(s);
    }
    next();
  }

  /* state 是 "W=255 R=1 V=2280 A=0 ..." 键值对; 翻成 /api/status 的 JSON 形状,
     让 refresh() 一行都不用改 */
  function cloudApplyState(txt) {
    var o = {}, i, parts = String(txt).trim().split(/\s+/);
    for (i = 0; i < parts.length; i++) {
      var k = parts[i].indexOf('=');
      if (k > 0) o[parts[i].slice(0, k)] = parts[i].slice(k + 1);
    }
    function n(v) { var x = parseInt(v, 10); return isNaN(x) ? 0 : x; }
    var w = n(o.W), relays = [];
    for (i = 0; i < 8; i++) relays.push(!!((w >> i) & 1));
    cloud.status = {
      v: n(o.V), ia: n(o.I), ib: 65535, p: n(o.P),
      relays: relays,
      run: n(o.R) !== 0,
      sta: true, sta_ip: '', ap: false, clients: 0,
      metering: true,
      mode: n(o.M),
      alarm: n(o.A) !== 0,
      blink: n(o.B) !== 0,
      fault: n(o.F),
      ready: true
    };
  }

  /* 发一条命令。
     verify 可选: 传一个"是否仍未生效"的判断函数 —— 1.5 秒后若仍未生效就重发一次。
     为什么需要: H5 与上位机是两个独立客户端, 共用一个单线程串口桥, 同一瞬间
     下发会撞车, 偶尔有一条被挤掉(用户看到"变绿又变灰")。RELAY 幂等(重复设同一
     档无副作用), 所以重发是安全的 —— 代价只是偶尔多一帧, 换来"点了必然生效"。 */
  function cloudSend(cmd) {
    if (!cloud.cli || !cloud.cli.connected) { toast(T('connFail'), true); return; }
    cloud.cli.publish(cloud.tCmd, (++cloud.rid) + '|' + cmd, { qos: 1 });
    /* ⚠ 2026-12-07 去掉了"1.5 秒未生效则自动重发"。
       它确实能救回被挤掉的命令, 但和"用户等不及又点一次"叠加时会造成
       继电器**开→关→开**三连动作(用户实测: 点 3 再点 4, 第 4 路抖三下)。
       命令可靠性改由设备侧暂存槽 + 控制命令优先来保证;
       H5 保持"一次点击只发一帧", 语义简单, 不会产生相反方向的命令。 */
  }

  /* 云端模式下的 api(): 状态读缓存(瞬时), 控制翻成行协议 */
  function cloudApi(path) {
    if (path === '/api/status') {
      if (cloud.status) return Promise.resolve(cloud.status);
      return Promise.reject(new Error('state 未到'));
    }
    var m;
    if ((m = path.match(/^\/api\/relay\/(\d+)\/(on|off)$/))) {
      cloudSend('RELAY ' + (parseInt(m[1], 10) - 1) + ' ' + (m[2] === 'on' ? 1 : 0));
      return Promise.resolve({ ok: true });
    }
    if ((m = path.match(/^\/api\/relay\/all\/(on|off)$/))) {
      cloudSend('RELAYALL ' + (m[1] === 'on' ? 255 : 0));
      return Promise.resolve({ ok: true });
    }
    if (path === '/api/start') { cloudSend('SEQ 1'); return Promise.resolve({ ok: true }); }
    if (path === '/api/stop')  { cloudSend('SEQ 0'); return Promise.resolve({ ok: true }); }
    if ((m = path.match(/^\/api\/mode\/(\d+)$/))) {
      cloudSend('SELMODE ' + (parseInt(m[1], 10) - 1));   // 固件用 SELMODE 且 0 基
      return Promise.resolve({ ok: true });
    }
    return Promise.reject(new Error('云端模式不支持: ' + path));
  }

  function cloudConnect() {
    /* ★ 2026-12-09: 服务器/账号/密码来自常量(界面上已无输入框), 只有设备 ID 是用户填的。
       设备 ID 空则直接提示, 不要等到 MQTT 才报错。 */
    var cfg = {
      host: CLOUD_HOST,
      dev:  (($('cDev') && $('cDev').value) || '').trim().toUpperCase(),
      user: '',      /* 下面按"用户名 = 设备 ID"填 */
      pass: CLOUD_PASS
    };
    cfg.user = CLOUD_USER || cfg.dev;
    if (!cfg.host || !cfg.dev) {
      cloudStatus('请填写设备 ID');
      return;
    }
    cloudSaveCfg(cfg);
    cloudStatus('正在加载 mqtt 库…');

    cloudLoadLib(function (err) {
      if (err) { cloudStatus('mqtt.js 加载失败，检查网络'); return; }
      if (cloud.cli) { try { cloud.cli.end(true); } catch (e) {} cloud.cli = null; }

      cloud.devId  = cfg.dev;
      cloud.tState = 'st328e/' + cfg.dev + '/state';
      cloud.tCmd   = 'st328e/' + cfg.dev + '/cmd';
      cloud.on     = true;
      cloud.status = null;

      cloudStatus('连接中…');
      cloud.cli = mqtt.connect(cfg.host, {
        username: cfg.user, password: cfg.pass,
        clientId: 'h5_' + Math.random().toString(16).slice(2, 10),
        keepalive: 60, reconnectPeriod: 4000, connectTimeout: 8000, clean: true
      });

      cloud.cli.on('connect', function () {
        cloudStatus('已连接，等待状态…');
        cloud.cli.subscribe(cloud.tState, { qos: 0 });
        loadSelf();                       // 设备卡换成设备 ID
        refresh();
      });
      cloud.cli.on('message', function (t, p) {
        cloudApplyState(p.toString());
        /* ★ 2026-12-09: 记住这台设备的局域网 IP。
           二维码只能带设备 ID(QR 容量 53 字节装不下 IP), 所以本地优先靠这个缓存:
           首次扫码走云端, 一旦收到 state 里的 sta_ip 就存下来; 以后同一手机回到
           同一局域网, tryLanFirst() 会先探测它, 通了就走本地(10ms 级), 不通再云端。 */
        try {
          var st = JSON.parse(p.toString());
          if (st && st.sta_ip && /^\d{1,3}(\.\d{1,3}){3}$/.test(st.sta_ip)) {
            localStorage.setItem('lan_ip_' + (cloud.devId || ''), st.sta_ip);
          }
        } catch (e) {}
        cloudStatus('已连接 · ' + cloud.devId);
        hideConnMask();                   // 连上了, 撤掉"正在连接/连接失败"遮罩
        refresh();                        // 收到即刷, 不等轮询周期
      });
      cloud.cli.on('close', function () {
        if (cloud.on) { cloudStatus('连接断开，重试中…'); setLink(false, T('connFail')); }
      });
      cloud.cli.on('error', function (e) {
        cloudStatus('错误: ' + (e && e.message ? e.message : e));
      });
    });
  }

  /* ★ 2026-12-09: 扫码打开时**优先尝试局域网直连**(延迟 ~10ms, 云端 150ms+)。
     二维码只带设备 ID(QR 容量 53 字节, 塞不下 IP), 局域网 IP 靠上次记住的缓存
     (见 cloud.cli.on('message') 里写 lan_ip_*)。探测超时 2 秒, 不通就回落云端,
     绝不让用户干等。这样"手机在本地路由器下"就自动走本地, 不在才连外网。 */
  function tryLanFirst(cb) {
    var ip = '';
    try { ip = localStorage.getItem('lan_ip_' + (cloudLoadCfg().dev || '')) || ''; } catch (e) {}
    if (!ip) { ip = (cloudLoadCfg().lan || ''); }   // 二维码直接带来的 IP(v4 才有余量装)
    if (!ip) { cb(false); return; }
    var done = false;
    var timer = setTimeout(function () {
      if (done) return; done = true; cb(false);
    }, 2000);
    fetch('http://' + ip + '/api/status', { mode: 'cors' })
      .then(function (r) { return r.json(); })
      .then(function (s) {
        if (done) return; done = true; clearTimeout(timer);
        if (s && typeof s.v !== 'undefined') {
          apiBase = 'http://' + ip;      // 本地直连: api() 走 fetch, 不经过 MQTT
          cloud.on = false;
          cb(true);
        } else { cb(false); }
      })
      .catch(function () {
        if (done) return; done = true; clearTimeout(timer); cb(false);
      });
  }

  /* ★ 2026-12-09: 云端连接状态遮罩。
     背景: 设备"远程控制"关掉 / 没上云 / 手机没网时, 外网页面以前照样显示控制界面,
     用户以为能控, 点了没反应。现在: 连云端期间盖一层"正在连接", 失败就明确报
     "连接失败", 不让人误以为设备在线。
     连上(收到 state)后自动撤掉 —— 见 cloud.cli.on('message') 里的 hideConnMask()。 */
  function showConnMask(kind) {
    var isEn = (lang === 'en');
    /* ★ 2026-12-14: 新增 'nonet' —— 本地能通但没有外网(路由器不接外网)。
       与 'fail'(设备没上云/远程控制关闭)区分开, 否则用户会去查设备设置,
       其实是这个网络根本上不了互联网。 */
    var title = (kind === 'nonet')
      ? (isEn ? 'No Internet' : '当前无外网')
      : (kind === 'fail')
        ? (isEn ? 'Connection Failed' : '连接失败')
        : (isEn ? 'Connecting to cloud…' : '正在连接云端…');
    var m = document.getElementById('connMask');
    if (!m) {
      m = document.createElement('div');
      m.id = 'connMask';
      m.style.cssText = 'position:fixed;left:0;top:0;right:0;bottom:0;z-index:99998;' +
        'background:var(--bg);display:flex;flex-direction:column;align-items:center;' +
        'justify-content:center;padding:28px;text-align:center;color:var(--txt)';
      document.body.appendChild(m);
    }
    var html = '<div style="font-size:17px;font-weight:600;margin-bottom:10px">' + title + '</div>';
    if (kind === 'nonet') {
      html += '<div style="font-size:13px;color:var(--sub);line-height:1.8">' +
              (isEn ? 'This Wi-Fi has no internet access.<br>Use 「Local」 to control the device.'
                    : '这个 Wi-Fi 没有连接互联网<br>请改用「本地连接」直接控制设备') + '</div>' +
              '<button id="connRetry" style="margin-top:22px;padding:10px 26px;border:0;' +
              'border-radius:8px;background:var(--accent);color:#06121a;font-size:14px;' +
              'font-weight:600;cursor:pointer">' + (isEn ? 'Retry' : '重试') + '</button>';
    } else if (kind === 'fail') {
      html += '<div style="font-size:13px;color:var(--sub);line-height:1.8">' +
              (isEn ? 'Device is not online,<br>or Remote Control is turned off'
                    : '设备未上云<br>或「远程控制」已关闭') + '</div>' +
              '<button id="connRetry" style="margin-top:22px;padding:10px 26px;border:0;' +
              'border-radius:8px;background:var(--accent);color:#06121a;font-size:14px;' +
              'font-weight:600;cursor:pointer">' + (isEn ? 'Retry' : '重试') + '</button>';
    } else {
      html += '<div style="font-size:13px;color:var(--sub)">' +
              (isEn ? 'Please wait…' : '请稍候…') + '</div>';
    }
    m.innerHTML = html;
    m.style.display = 'flex';
    document.body.classList.add('picking');
    var r = document.getElementById('connRetry');
    if (r) {
      r.onclick = function () {
        /* ★ 2026-12-09: 重试 = 原地重连, **不能 location.reload()**。
           原来刷新页面会带着 ?picked=1 重新加载, 于是跳过选择层直接进控制界面 ——
           用户看到的是"点了重试反而跳到了 H5 界面"(实测)。 */
        if (cloud.on) cloudDisconnect();
        cloud.status = null;
        showConnMask('connecting');
        cloudConnect();
        setTimeout(function () {
          if (!cloud.status) showConnMask('fail');
        }, 12000);
      };
    }
  }

  function hideConnMask() {
    var m = document.getElementById('connMask');
    if (m) m.style.display = 'none';
    document.body.classList.remove('picking');
  }

  function cloudDisconnect() {
    cloud.on = false;
    if (cloud.cli) { try { cloud.cli.end(true); } catch (e) {} cloud.cli = null; }
    cloud.status = null;
    cloudStatus('已断开');
    setLink(false, T('connFail'));
  }

  /* ★ 2026-12-07: 手机息屏时系统会挂起 WebSocket, 亮屏后 mqtt.js 往往还没恢复
     (reconnectPeriod 被冻结的计时器拖住), 而 UI 仍显示"已连接" —— 用户马上点
     开关就是一次注定失败的 publish, 提示"连接失败"。
     监听可见性: 回到前台且连接已断, 立刻重建连接。 */
  document.addEventListener('visibilitychange', function () {
    if (document.hidden || !cloud.on) return;      // 息屏 / 非云模式: 不管
    if (cloud.cli && cloud.cli.connected) return;   // 连接还活着
    try { if (cloud.cli) cloud.cli.end(true); } catch (e) {}
    cloud.cli = null;
    cloudConnect();
  });

  function api(path, method, opt) {
    if (cloud.on) return cloudApi(path);
    opt = opt || {};
    var toMs = opt.timeout || 2500;
    function once() {
      /* ★ 2026-12-11: 必须带超时。fetch 的默认超时长达数分钟, ESP 忙/半连接时
         请求会一直 pending; 而状态轮询是 promise 串行的, **一个挂起就把整条链
         停住** —— 表现就是"继电器一路一路在动, 按钮完全不动", 直到用户再操作。
         (原来用 setInterval 时不会停, 因为定时器照样触发; 改成串行后才有这个坑。) */
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var to = null, done = false;
      var finish = function () { if (!done) { done = true; if (to) clearTimeout(to); } };
      if (ctrl) to = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, toMs);
      return fetch(apiUrl(path), {
        method: method || 'GET',
        mode: apiBase ? 'cors' : 'same-origin',
        signal: ctrl ? ctrl.signal : undefined
      }).then(function (r) {
        if (!r.ok) { finish(); throw new Error('HTTP ' + r.status); }
        return r.json().then(function (j) { finish(); return j; },
                             function (e) { finish(); throw e; });
      }, function (e) { finish(); throw e; });
    }
    /* opt.noRetry: 状态轮询不重试 —— 失败就等下一拍(250ms 后), 重试只会在
       ESP 单连接上堆出并发请求, 反而把后面的正常请求挤掉。命令请求才重试。 */
    if (opt.noRetry) return once();
    return once().catch(function () {
      return new Promise(function (res, rej) {
        setTimeout(function () { once().then(res, rej); }, 150);
      });
    });
  }

  /* ============================================================
   *  设备身份 / 查找设备 (2026-09-29)
   *
   *  背景: STA 模式下多台设备的 mDNS 名都是 8ch-pmu.local(重名), IP 又是
   *  路由器 DHCP 分配会变, 用户无法分辨"这一页控制的是哪台机器"。
   *
   *  模型:
   *    - 本机(self): 拉 /api/device 得到 id/mac/name/ip, 显示在"当前设备"卡片;
   *    - 设备簿: localStorage 里一张列表(每项 {id,name,ip,mac}), 用户手填 IP 添加;
   *    - 选中: 点列表里某项 -> self 变 "" (本机) 或 "http://<ip>" (远程),
   *      所有控制/状态请求改发该基地址, 实现"选中哪台就控哪台"。
   *  说明: ESP 的 HTTP 服务已回 CORS *, 跨设备 GET 不会被浏览器拦。
   * ============================================================ */
  var DEV_KEY = 'pmu_devices';
  var SELF_KEY = 'pmu_self_key';      // 记住上次选中的设备(空 = 本机)
  var selfDev = null;                 // 本机身份 {id,name,ip,mac,...}
  var devSelKey = '';                 // 当前选中: '' = 本机, 否则 = 目标 ip
  var devListOpen = false;

  function loadDevList() {
    try { var raw = localStorage.getItem(DEV_KEY); return raw ? JSON.parse(raw) : []; }
    catch (e) { return []; }
  }
  function saveDevList(list) {
    try { localStorage.setItem(DEV_KEY, JSON.stringify(list)); } catch (e) {}
  }
  function findDev(list, key) {
    for (var i = 0; i < list.length; i++) if (list[i].ip === key) return list[i];
    return null;
  }

  /* ============================================================
   *  刷新设备簿里各台的名称 (2026-10-08 新增)
   *
   *  问题: 列表里那些"扫描发现"的设备, 名字是扫描那一刻从 /api/device
   *  取回来的快照。之后用户到【上位机】改了设备名, 手机列表不会跟着变 ——
   *  列表里还是旧名字(或者干脆是 IP)。
   *
   *  做法: 每次【展开设备列表】时, 对列表里每台设备重发一次
   *  GET http://<ip>/api/device, 用最新 self-reported 名字覆盖本地快照。
   *
   *  工程约束:
   *   - 跨设备请求 ⇒ 必须是 CORS 模式; 设备固件已对所有 /api/* 放 CORS 头。
   *   - 【并发上限】ESP8266 单射频 + HTTP 单连接串行 ⇒ 不能 254 个一起发。
   *     设备簿通常只有个位数条目, 但仍按 NAME_BATCH 分批, 留间隔。
   *   - 【失败不动它】探不到(关机/换 IP)时保留原记录, 不要删 ——
   *     设备可能只是暂时没上电, 删了用户还得重新扫。
   *   - 只在【列表展开】时刷, 不挂定时器: 设备簿变化不频繁, 省电省射频。
   * ============================================================ */
  var NAME_BATCH = 4;
  var namesRefreshing = false;

  function refreshDevNames() {
    if (namesRefreshing) return;
    var list = loadDevList();
    if (!list.length) { renderDevList(); return; }
    namesRefreshing = true;
    var queue = list.slice();
    var changed = false;

    function next() {
      if (!queue.length) {
        namesRefreshing = false;
        if (changed) { saveDevList(list); renderDevList(); }
        return;
      }
      var chunk = queue.splice(0, NAME_BATCH);
      Promise.all(chunk.map(function (d) {
        return probeDevice(d.ip).then(function (r) {
          if (!r) return null;                    // 探不到 ⇒ 保留原样
          var nm = r.name || r.id || d.name;
          if (nm && nm !== d.name) { d.name = nm; changed = true; }
          // name_en: 对方不一定填过(空串), 空串也要如实同步 —— 因为
          // H5 会按当前语言回落, 保留旧的英文名反而显示成"改了没反应"。
          var ne = r.name_en || '';
          if (ne !== (d.name_en || '')) { d.name_en = ne; changed = true; }
          if (r.id && r.id !== d.id) { d.id = r.id; changed = true; }
          if (r.mac && r.mac !== d.mac) { d.mac = r.mac; changed = true; }
          if (!!r.named !== !!d.named) { d.named = !!r.named; changed = true; }
          return null;
        });
      })).then(function () { setTimeout(next, 60); });
    }
    next();
  }
  function isValidIp(s) {
    return /^\d{1,3}(\.\d{1,3}){3}$/.test(s) &&
           s.split('.').every(function (o) { var n = +o; return n >= 0 && n <= 255; });
  }

  // 当前控制目标的显示名(用于 toast / 状态); 按当前语言选中/英名
  function targetLabel() {
    if (devSelKey === '') return (selfDev ? devNameOf(selfDev) : T('devSelf'));
    var d = findDev(loadDevList(), devSelKey);
    return d ? devNameOf(d) : devSelKey;
  }

  // HTML 转义（设备名/IP 由用户输入，插入 innerHTML 前必须转义，防注入/破版）
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function updateDevCard() {
    var nameEl = $('devName'), metaEl = $('devMeta');
    if (!nameEl) return;
    if (selfDev) {
      nameEl.textContent = devNameOf(selfDev);      // 按当前语言取中/英名
      var conn = selfDev.sta_conn
        ? (T('devSta') + ': ' + (selfDev.sta || '-'))
        : (T('devSta') + ': ' + T('devNotConn'));
      metaEl.innerHTML =
        T('devNames') + ': <b>' + esc(selfDev.id) + '</b> &nbsp; ' + esc(selfDev.mac) +
        '<br>' + T('devAp') + ': <b>' + esc(selfDev.ap_ip) + '</b> &nbsp; ' + conn;
    } else {
      nameEl.textContent = '--';
      metaEl.textContent = T('devQueryFail');
    }
    applyDevSwitchVisibility();
  }

  /* 顶部标题恒为产品名 "8CH-PMU 控制"(2026-10-08 用户定案: 不随设备名变化)。
     既不需要函数、也不写 document.title —— HTML 的 <title> 已写死同名,
     语言切换由 applyLang() 里的 setText('appTitle', T('appTitle')) 统一处理。 */

  /* ============================================================
   *  「切换设备」显隐 (2026-10-08, 判据二次修正)
   *
   *  规则(用户定案):
   *    - 手机通过【设备热点 192.168.4.1】打开 H5 ⇒ 一律【隐藏】「切换设备」。
   *      理由(用户原话): 此时手机不在路由器网段, 切到别的设备也控不了 ——
   *      露出一个切过去就失效的入口只会误导。
   *      ⚠️ 注意这条**与设备自身有没有连路由器无关**: 设备可能一边开着热点、
   *      一边又 STA 连了路由器(截图实测 STA:192.168.2.101 + 手机走 192.168.4.1),
   *      这时仍要隐藏 —— 因为"手机所在网段"才是能不能控到别台的真正前提。
   *    - 手机通过【路由器网段(其它 IP)】打开 H5, 且本机 sta_conn=true ⇒ 显示。
   *
   *  判据 = ① 页面来源是否热点地址  AND  ② 本机自报 sta_conn。
   *    · ① 用 location.hostname 判断(页面由设备自身提供 ⇒ hostname 就是入口地址)。
   *    · ② 取同源 /api/device, 不受"当前控制目标"影响, 语义稳定。
   *  ⚠️ 兜底: 任一条件取不到 ⇒ 按"隐藏"处理 —— 隐藏一个用不了的入口,
   *     比露出一个点了没反应的入口体验好。
   * ============================================================ */

  /* 页面是否由设备热点入口提供。
     ★ 2026-12-11: 不再写死 192.168.4.1 —— 用户可能改 AP 网段(换网关/换路由器),
       写死的话"切换设备"按钮会在热点模式下错误出现。优先用设备自报的 ap_ip
       (/api/device 里的 "ap_ip"), 拿不到时才回退默认值。 */
  var AP_ENTRY_IP = '192.168.4.1';      // 仅作 selfDev 未到时的兜底

  function isApEntry() {
    var h = location.hostname || '';
    if (selfDev && selfDev.ap_ip) return h === String(selfDev.ap_ip);
    return h === AP_ENTRY_IP;
  }

  function canSwitchDevice() {
    if (isApEntry()) return false;              // 手机走热点 ⇒ 一律隐藏(切了也控不到)
    return !!(selfDev && selfDev.sta_conn === true);
  }

  function applyDevSwitchVisibility() {
    var can = canSwitchDevice();
    var btn = $('devListBtn');
    if (btn) btn.style.display = can ? '' : 'none';
    // 隐藏入口的同时, 折叠面板必须收起 —— 否则会留着上次展开的空壳列表
    if (!can && devListOpen) {
      devListOpen = false;
      var box = $('devList');
      if (box) box.style.display = 'none';
    }
    // 显性提示: 隐藏按钮后, 用户可能疑惑"为什么没有切换设备", 给一句说明。
    // 文案区分两种情况: 走热点 / 设备没连路由器。
    var hint = $('devSwitchHint');
    if (hint) {
      hint.style.display = can ? 'none' : '';
      if (!can) hint.textContent = isApEntry() ? T('devSwitchHintAp') : T('devSwitchHintNoSta');
    }
  }

  function renderDevList() {
    var box = $('devListItems');
    if (!box) return;
    var list = loadDevList();
    var html = '';
    // 本机固定置顶。本机名字直接用 selfDev(同源 /api/device 拿的, 最权威)
    if (selfDev) {
      html += devItemHtml(devNameOf(selfDev), selfDev.id + ' · ' + selfDev.ip, '', true, !!selfDev.named);
    }
    // 其它设备: 名字来自设备簿(name 由扫描/刷新时从对方 /api/device 取回)
    // 次要行给出 IP, 这样"哪个名字对应哪个地址"一眼可见。
    for (var i = 0; i < list.length; i++) {
      var d = list[i];
      var sub = d.mac ? (d.mac + ' · ' + d.ip) : d.ip;
      html += devItemHtml(devNameOf(d), sub, d.ip, false, !!d.named);
    }
    if (!html) html = '<div class="dev-list-head">' + esc(T('devListEmpty')) + '</div>';
    box.innerHTML = html;
    // 绑定
    box.querySelectorAll('.dev-item').forEach(function (el) {
      var key = el.getAttribute('data-key');
      var ub = el.querySelector('.use');
      if (ub) ub.addEventListener('click', function () { switchDevice(key); });
      var db = el.querySelector('.del');
      if (db) db.addEventListener('click', function () { delDevice(key); });
    });
  }
  /* 渲染一行设备。
     参数:
       name   设备名(用户在【上位机】设的名字; 没设过则是派生 ID 或 IP)
       sub    次要行(设备ID · IP 或 MAC)
       key    切换用的 key: '' = 本机 / '<ip>' = 远程
       isSelf 是否本机
       named  该设备是否【在上位机命名过】—— 决定名字后面要不要标「未命名」
     名字与 IP 分成两行显示, 是为了让"这是名字不是地址"一眼可辨。 */
  function devItemHtml(name, sub, key, isSelf, named) {
    var isCur = (key === devSelKey);
    var btns = '';
    if (isCur) btns += '<button disabled style="opacity:.7">' + esc(T('devCur')) + '</button>';
    else       btns += '<button class="use">' + esc(T('devUse')) + '</button>';
    if (!isSelf) btns += '<button class="del">' + esc(T('devDel')) + '</button>';
    var tag = '';
    if (isSelf)      tag = ' <span class="dev-tag">(' + esc(T('devSelf')) + ')</span>';
    else if (!named) tag = ' <span class="dev-tag">(' + esc(T('devUnnamed')) + ')</span>';
    return '<div class="dev-item' + (isCur ? ' cur' : '') + '" data-key="' + esc(key) + '">' +
             '<div class="dev-item-info">' +
               '<div class="dev-item-name">' + esc(name) + tag + '</div>' +
               '<div class="dev-item-id">' + esc(sub) + '</div>' +
             '</div>' +
             '<div class="dev-item-btns">' + btns + '</div>' +
           '</div>';
  }

  // 切换控制目标: key = '' 本机 / '<ip>' 远程
  function switchDevice(key) {
    devSelKey = key || '';
    try { localStorage.setItem(SELF_KEY, devSelKey); } catch (e) {}
    apiBase = devSelKey ? ('http://' + devSelKey) : '';
    // 切目标 = 全新一台机器, 本地乐观态必须清空, 否则会拿上一台的通道/模式显示
    for (var i = 0; i < CH_COUNT; i++) { relayState[i] = 0; relayLocalTs[i] = 0; }
    runState = false; runLocalTs = 0; selectedMode = 0; modeLocalTs = 0;
    renderRelays(); renderScenes(); renderStart();
    renderDevList();                     // 高亮新的当前目标(本机卡身份不变, 不用刷)
    toast(T('devSwitched', targetLabel()));
    refresh();
  }

  function addDevice() {
    var inp = $('devAddIp');
    if (!inp) return;
    var v = (inp.value || '').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (!isValidIp(v)) { toast(T('devAddBad'), true); return; }
    var list = loadDevList();
    if (findDev(list, v)) { toast(T('devAddDup'), true); return; }
    var item = { id: '', name: v, name_en: '', ip: v, mac: '' };
    list.push(item);
    saveDevList(list);
    inp.value = '';
    toast(T('devAdded'));
    // 探一下这台设备, 拿到它的真实 id/名字(跨设备 GET /api/device)
    fetch('http://' + v + '/api/device', { mode: 'cors' })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (d && d.id) {
          var l2 = loadDevList(), t = findDev(l2, v);
          if (t) {
            t.id = d.id; t.name = d.name || d.id; t.name_en = d.name_en || '';
            t.mac = d.mac || ''; t.named = !!d.named;
            saveDevList(l2);
          }
          renderDevList();
        }
      }).catch(function () { /* 探不到就保留用户填的 ip 当名字 */ });
    renderDevList();
  }

  function delDevice(key) {
    var list = loadDevList().filter(function (d) { return d.ip !== key; });
    saveDevList(list);
    if (devSelKey === key) switchDevice('');   // 删的正是当前目标 -> 回本机
    else renderDevList();
  }

  /* ============================================================
   *  自动扫网段发现设备 (2026-09-29)
   *
   *  场景: 多台设备都连同一路由器(STA), 但 mDNS 名重名(只解析到一台)、IP 又由
   *  DHCP 分配, 用户无法列出"局域网里到底有哪几台"。
   *
   *  做法: 从【本页来源地址】推出所在网段(页面由设备自身提供, 所以 location
   *  .hostname 就是某台设备的 IP), 依次探测该网段每个主机(1~254)的
   *  /api/device。凡是 8CH-PMU 都会应答, 于是把发现的所有机器列出来。
   *
   *  工程约束(重要):
   *   - 【同一子网】才能扫。手机在 5G/别的网段时, 浏览器根本发不到 192.168.x.x,
   *     扫不出东西 —— 此时退回手填 IP。
   *   - ESP8266 只有 1 个射频, 且 HTTP 服务是单连接串行的。254 个并发会把设备
   *     打爆, 所以【分批】: 每批 SCAN_BATCH 个并发, 批与批之间留一点间隔。
   *   - 用【短超时】(SCAN_TIMEOUT) + AbortController: 没响应的 IP 要尽快放弃,
   *     否则一道 254 个 IP 要等到几百秒。手机上没响应的多半是"连不上"(快速
   *     RST) 而非超时, 所以整体其实很快。
   *   - 探测用简单 GET、不带自定义头 ⇒ 不触发 CORS 预检(OPTIONS), 省一轮往返。
   *   - 扫描【不包含】本机(本机已在列表置顶), 也不重复添加已知 IP。
   * ============================================================ */
  var SCAN_BATCH = 12;          // 每批并发数(照顾 ESP6266 单连接与手机并发上限)
  var SCAN_TIMEOUT = 1200;      // 单个 IP 的等待上限(ms); 无响应即放弃
  var scanning = false;
  var scanAbort = false;

  // 从 location.hostname 求本网段前缀 "a.b.c."; 非 IPv4(如 .local 名字)返回 null
  function lanPrefix() {
    var h = (location.hostname || '');
    var m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}$/);
    if (!m) return null;
    return m[1] + '.' + m[2] + '.' + m[3] + '.';
  }

  // 探测单个 IP 的 /api/device; 成功返回设备对象, 失败/超时返回 null
  function probeDevice(ip) {
    return new Promise(function (resolve) {
      var done = false;
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        if (ctrl) { try { ctrl.abort(); } catch (e) {} }
        resolve(null);
      }, SCAN_TIMEOUT);
      var opt = { method: 'GET', mode: 'cors' };
      if (ctrl) opt.signal = ctrl.signal;
      fetch('http://' + ip + '/api/device', opt)
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (d) {
          if (done) return;
          done = true; clearTimeout(timer);
          resolve((d && d.id) ? d : null);
        })
        .catch(function () {
          if (done) return;
          done = true; clearTimeout(timer);
          resolve(null);
        });
    });
  }

  function setScanBtn(text, disabled) {
    var b = $('devScanBtn');
    if (!b) return;
    b.textContent = text;
    b.disabled = !!disabled;
  }

  function scanLan() {
    if (scanning) { scanAbort = true; setScanBtn(T('devScanStop'), false); return; }
    var prefix = lanPrefix();
    if (!prefix) { toast(T('devScanNoIp'), true); return; }

    var myIp = location.hostname;
    var known = {};                            // 已知 IP, 避免重复
    loadDevList().forEach(function (d) { known[d.ip] = true; });
    var found = [];
    var queue = [];
    for (var i = 1; i <= 254; i++) {
      var ip = prefix + i;
      if (ip === myIp) continue;               // 本机已置顶, 不重复
      if (known[ip]) continue;                 // 列表里已有
      queue.push(ip);
    }

    scanning = true; scanAbort = false;
    var total = queue.length, done = 0;
    setScanBtn(T('devScanStop'), false);
    setScanStatus(T('devScanning', 0, total));

    function batch() {
      if (scanAbort || queue.length === 0) { finish(); return; }
      var chunk = queue.splice(0, SCAN_BATCH);
      Promise.all(chunk.map(function (ip) {
        return probeDevice(ip).then(function (d) {
          done++;
          if (d) { found.push({ id: d.id, name: d.name || d.id, name_en: d.name_en || '', ip: ip, mac: d.mac || '', named: !!d.named }); }
          return null;
        });
      })).then(function () {
        setScanStatus(T('devScanning', done, total));
        setTimeout(batch, 60);                 // 批间小憩, 给 ESP 喘息
      });
    }

    function finish() {
      scanning = false;
      setScanBtn(T('devScan'), false);
      var list = loadDevList();
      found.forEach(function (f) { if (!findDev(list, f.ip)) list.push(f); });
      saveDevList(list);
      renderDevList();
      var n = found.length;
      setScanStatus(n ? T('devScanFound', n) : T('devScanNone'));
      toast(n ? T('devScanFound', n) : T('devScanNone'), !n);
    }

    batch();
  }
  function setScanStatus(txt) { setText('devScanStatus', txt || ''); }

  /* 拉"本机"身份 —— 注意必须用【同源】路径(不走 apiBase):
     设备卡与列表里的"本机"项永远是"这一页由哪台设备提供", 与当前控制目标无关。
     若这里走 apiBase, 切到远程设备后本机卡会变成远程身份, 语义就乱了。 */
  function loadSelf() {
    /* 云端模式没有"本机设备"这一说 —— 身份直接用云端配置里的设备 ID,
       否则下面这句同源 fetch 在公网站点上必然 404, 设备卡会一直显示 -- */
    if (cloud.on) {
      selfDev = { id: cloud.devId, mac: '', name: cloud.devId, name_en: cloud.devId,
                  ip: '', sta_ip: '', ap: false, clients: 0 };
      updateDevCard(); renderDevList();
      return Promise.resolve(selfDev);
    }
    return fetch('/api/device', { method: 'GET' }).then(function (r) { return r.json(); }).then(function (d) {
      if (d && d.id) selfDev = d;
      updateDevCard();
      renderDevList();
      return d;
    }).catch(function () {
      selfDev = null;
      updateDevCard();
    });
  }

  function refresh() {
    /* 命令在途时跳过轮询, 避免和点击冲突导致误报。
       ★ 但启停动作期间必须放行(seqFastUntil 窗口内): 点启动后 busy 会持续到
       /api/start 返回, 这段正是继电器最密集动作的时刻, 停摆就会漏掉整个过程。
       放行是安全的: ESP 的 /api/status 只读内存缓存、立即返回, 不占串口桥。 */
    if (busy && Date.now() >= seqFastUntil) return;
    /* 轮询不重试(失败等下一拍), 超时 2.2 秒 ——
       ⚠ 不能压太短: 时序期间 ESP 要同时应付串口桥和 HTTP, 响应可能 1.5~2 秒,
       之前压到 1.2 秒导致**每次都超时**, 表现为"连接失败且不恢复"(用户实测)。
       2.2 秒能覆盖最坏情况; 真挂了由轮询兜底(3 秒)接手, 不会卡死。 */
    return api('/api/status', 'GET', { noRetry: true, timeout: 3000 }).then(function (s) {
      /* 仅当 GD32 真正回包(ready)时，才用服务器状态覆盖本地；否则某次
         轮询错过(ESP 桥缓存仍返上次值)不会把通道/启动键刷成灰色或闪变。 */
      var now = Date.now();
      if (s.ready && Array.isArray(s.relays)) {
        {
          var changed = false;
          for (var i = 0; i < CH_COUNT; i++) {
            var serverVal = s.relays[i] ? 1 : 0;
            // 本地刚乐观写入过的通道：在 settle 窗口内保持本地值，除非服务器已跟上(值一致)提前释放，
            // 否则 ESP 的 STATUS 缓存滞后一轮会把刚翻绿/关灰的 UI 覆写回旧态，造成闪变。
            if ((now - relayLocalTs[i]) < SETTLE_MS) {
              if (serverVal === relayState[i]) relayLocalTs[i] = 0;  // 服务器已跟上 → 释放 hold
            } else if (relayState[i] !== serverVal) {
              relayState[i] = serverVal; changed = true;             // 窗口外：用真实状态校正
            }
          }
          if (changed) renderRelays();
        }
      }
      if (s.ready) {
        // 运行态同样做 settle 保护（启动/停止键也怕读到旧 run 闪变）
        if ((now - runLocalTs) < SETTLE_MS) {
          if (!!s.run === runState) runLocalTs = 0;
        } else if (runState !== !!s.run) {
          runState = !!s.run;
        }
        renderStart();
      }
      // 模式反向同步：GD32 面板改模式时通过 MODECHANGED 上行，ESP 缓存进 status.mode。
      // 仅当 ready 且 mode 合法时同步本地选中态，避免未上报(0)把选中清掉。
      if (s.ready && typeof s.mode === 'number' && s.mode >= 1 && s.mode <= 8) {
        if ((now - modeLocalTs) < SETTLE_MS) {
          if (s.mode === selectedMode) modeLocalTs = 0;   // 服务器已跟上 → 释放 hold
        } else if (selectedMode !== s.mode) {
          selectedMode = s.mode; renderScenes(); renderStart();
        }
      }
      renderMeters(s);
      /* 电压报警边沿：上升沿启动手机蜂鸣/震动，下降沿停止（与下位机硬件蜂鸣同节奏） */
      var al = (s.alarm === true);
      if (al && !alarmActive) startAlarmSound();
      else if (!al && alarmActive) stopAlarmSound();
      alarmActive = al;
      var clients = s.clients || 0;
      pollFailAt = 0;                   // 成功一次就清零, 恢复正常显示
      setLink(true, T('connected', clients));
    }).catch(function (e) {
      /* ★ 2026-12-11: 按**持续时间**分档, 而不是按失败次数。
         周期会随响应快慢变化(串行链), 用次数判定在慢响应时毫无意义。
         ① <3 秒  : 不动, 保持上次状态(偶发慢一拍完全无感)
         ② 3~10 秒: 显示"重连中…"(灰色, 不吓人)
         ③ ≥10 秒 : 才显示"连接失败" */
      if (!pollFailAt) pollFailAt = Date.now();
      var failMs = Date.now() - pollFailAt;
      /* ★ 自动回退: 当前页面本身就是一台设备(内网 IP), 但请求发的是"别的 IP"
         (通常是设备换地址后残留的旧值), 连续失败 5 秒就切回同源 —— 否则用户会
         一直看到"连接失败"却不知道是被旧地址坑了。切换时明确提示, 避免误以为
         控制的是另一台。 */
      if (apiBase && failMs > 5000 && /^\d{1,3}(\.\d{1,3}){3}$/.test(location.hostname || '')) {
        apiBase = ''; devSelKey = '';
        try { localStorage.removeItem(SELF_KEY); } catch (e) {}
        pollFailAt = 0;
        if (typeof toast === 'function') toast(T('switchedLocal'), false);
        loadSelf();
        return;
      }
      if (failMs < 5000) return;
      if (failMs < 20000) { setLink(false, T('reconnecting')); return; }
      /* 远程目标不可达时, 明确提示是哪台设备掉线, 而不是笼统"连接失败" ——
         否则用户会以为是自己这台设备坏了。设备列表仍可点"本机"切回。 */
      if (devSelKey) setLink(false, T('connFail') + ' · ' + targetLabel());
      else           setLink(false, T('connFail'));
    });
  }

  var chDebounce = {};   // 每通道点击防抖(400ms): 防止"看着没反应→再点一次"把状态翻转回去
  function toggleRelay(ch) {
    if (busy) return;                 // 在途锁：快按被忽略，不叠加请求
    if (chDebounce[ch]) return;       // 同一通道 400ms 内只认一次
    /* 手动点单通道 = 结束快速轮询窗口, 回到常态节奏。
       之后 refresh 走标准的 SETTLE 保护路径(乐观值 3 秒内不被旧缓存覆盖),
       所以不会出现 绿→灰→绿。 */
    seqFastUntil = 0;
    chDebounce[ch] = true;
    setTimeout(function () { chDebounce[ch] = false; }, 400);
    var on = relayState[ch - 1] === 1;
    var action = on ? 'off' : 'on';
    var prev = relayState[ch - 1];
    // 乐观更新：点击立即翻转 UI，不等 1~2 秒的 fetch 往返。
    // 继电器在 ESP 把命令发给 GD32 时就吸合，UI 也应同步即刻反映。
    // 标记本地写入时间戳 → refresh 在 settle 窗口内不回写该通道(ESP STATUS 缓存滞后一轮)，
    // 等其跟上(值一致)或窗口到期才恢复校正，消除“绿→灰→绿”闪变。
    relayState[ch - 1] = on ? 0 : 1;
    relayLocalTs[ch - 1] = Date.now();
    renderRelays();
    busy = true;
    setTimeout(function () { busy = false; }, 4000);   // 看门狗：防止 fetch 永久 pending 锁死点击
    api('/api/relay/' + ch + '/' + action).then(function (s) {
      if (s && s.ok) { /* 乐观态已正确，refresh 会用真实状态校正 */ }
      else {
        relayState[ch - 1] = prev; renderRelays();
        relayLocalTs[ch - 1] = 0;   // 失败回滚：立即解除 hold，下一轮 poll 校正
        toast(T('toastChOpFail', ch), true);
      }
    }).catch(function () {
      relayState[ch - 1] = prev; renderRelays();
      relayLocalTs[ch - 1] = 0;
      toast(T('toastChComFail', ch), true);
    }).then(function () { busy = false; refresh(); });   // 成功后立即回读真实状态
  }

  /* 全部开启 / 全部关闭（2026-12-02 由单个"全部关闭"改成一对按钮）
   *   on=true → 全开, on=false → 全关。
   * 下位机侧对应 RELAYALL <mask>：0=全关、255=全开，8 路逐路错峰 8ms 吸合
   * （drv_seq.c 的 RELAY_STAGGER_MS，防 8 个线圈同时上电把 CH390 PHY 打掉）。
   * 乐观更新 8 路状态 + 打本地时间戳，等 ESP 的 STATUS 缓存跟上，
   * 避免"绿一下又灰回去"的闪变。 */
  function allSet(on) {
    if (busy) return;
    busy = true;
    setTimeout(function () { busy = false; }, 4000);
    /* 全开/全关是瞬时动作: 打断可能还在跑的时序插值动画, 否则动画会把 8 路又"逐路演一遍" */
    seqFastUntil = 0;
    var v = on ? 1 : 0;
    var dropHold = function () {
      for (var i = 0; i < CH_COUNT; i++) relayLocalTs[i] = 0;  // 失败：解除 hold，下轮 poll 校正
    };
    api('/api/relay/all/' + (on ? 'on' : 'off')).then(function (s) {
      if (s && s.ok) {
        for (var i = 0; i < CH_COUNT; i++) { relayState[i] = v; relayLocalTs[i] = Date.now(); }
        renderRelays();
        toast(on ? T('toastAllOn') : T('toastAllOff'));
      } else {
        dropHold();
        toast(T('toastComFail'), true);
      }
    }).catch(function () {
      dropHold();
      toast(T('toastComFail'), true);
    })
      .then(function () { busy = false; refresh(); });
  }

  function setStart(on) {
    if (busy) return;
    busy = true;
    setTimeout(function () { busy = false; }, 4000);
    // 乐观更新运行态并标记本地写入：避免 refresh 读旧 run 造成启动键闪变。
    runState = on; runLocalTs = Date.now(); renderStart();
    /* 启停期间进入快速轮询(250ms)并立即重排调度 —— 下一拍原本可能 1.5 秒后才到,
       而通道间隔只有几百毫秒, 醒来时继电器早就动作完了。
       不做任何前端插值: GD32 会用 "WCHG" 主动上报每次掩码变化, ESP 立刻写缓存,
       所以这里取到的就是真值。 */
    seqFastUntil = Date.now() + 180000;
    pollLoop();
    api(on ? '/api/start' : '/api/stop').then(function (s) {
      if (s && s.ok) { toast(on ? T('toastSeqStart') : T('toastSeqStop')); }
      else { runState = !on; runLocalTs = 0; renderStart(); seqFastUntil = 0; toast(T('toastSeqOpFail'), true); }
    }).catch(function () { runState = !on; runLocalTs = 0; renderStart(); seqFastUntil = 0; toast(T('toastComFail'), true); })
      .then(function () { busy = false; refresh(); });
  }

  function applyMode(idx) {
    if (busy) return;
    seqFastUntil = 0;      // 切模式是瞬时动作, 同样让时序动画让位
    var prev = selectedMode;
    // 乐观更新：点击立即高亮选中，不等 fetch 往返。
    // SELMODE 只装载不运行，UI 选中态与后端 current_mode 一致；标记本地写入时间戳，
    // refresh 在 settle 窗口内不回写(服务器 mode 滞后一轮)，消除“闪回旧模式”。
    // fetch 失败则回滚选中并解除 hold。
    selectedMode = idx;
    modeLocalTs = Date.now();
    renderScenes();
    renderStart();
    busy = true;
    setTimeout(function () { busy = false; }, 4000);
    api('/api/mode/' + idx).then(function (s) {
      if (s && s.ok) { toast(T('toastSelected', MODE_NAMES[lang][idx - 1])); }
      else {
        selectedMode = prev; modeLocalTs = 0; renderScenes(); renderStart();
        toast(T('toastModeFail'), true);
      }
    }).catch(function () {
      selectedMode = prev; modeLocalTs = 0; renderScenes(); renderStart();
      toast(T('toastComFail'), true);
    }).then(function () { busy = false; refresh(); });
  }

  function renderStart() {
    if (!startBtn) return;
    // 只改文字 span（按钮内还有电源符号 SVG，整体 textContent 会把图标覆盖掉）
    var startLabel = $('startLabel');
    if (startLabel) startLabel.textContent = runState ? T('stop') : T('start');
    startBtn.className = 'btn btn-start' + (runState ? ' running' : '');
    if (startHint) {
      if (runState) {
        startHint.textContent = T('seqRunning');
      } else if (selectedMode) {
        startHint.textContent = T('seqHintMode', MODE_NAMES[lang][selectedMode - 1]);
      } else {
        startHint.textContent = T('seqHintDefault');
      }
    }
  }

  // 应用当前语言：翻译所有静态文案 + 重建动态内容（通道名/模式名/按钮）。
  function applyLang() {
    document.documentElement.lang = (lang === 'en') ? 'en' : 'zh-CN';
    // 顶部标题恒为产品名, 随语言切换更新(不随设备名变化)
    setText('appTitle', T('appTitle'));
    setText('hLiveStatus', T('hLiveStatus'));
    setText('lblVoltage', T('lblVoltage'));
    setText('lblCurrent', T('lblCurrent'));
    setText('hSeqStart', T('hSeqStart'));
    setText('hModes', T('hModes'));
    setText('hChannels', T('hChannels'));
    setText('allOn', T('allOn'));
    setText('allOff', T('allOff'));
    setText('hDevice', T('hDevice'));
    setText('devListBtn', T('devSwitch'));
    // ⚠️ devSwitchHint 的文字**不在这里设** —— 它有两种文案(走热点 / 未连路由器),
    //    由 applyDevSwitchVisibility() 按场景决定; 在这里写死会把正确文案覆盖掉。
    setText('devListHint', T('devSaved'));
    setText('devAddBtn', T('devAdd'));
    { var ip = $('devAddIp'); if (ip) ip.placeholder = T('devAddPh'); }
    // 查找设备按钮/提示：正在扫描时不要被语言切换覆盖掉状态文字
    var pf = lanPrefix();
    setText('devScanHint', T('devScanHint', pf || '192.168.1.'));
    if (!scanning) setText('devScanBtn', T('devScan'));
    updateDevCard();
    renderDevList();
    setText('linkText', T('connecting'));
    // 切换按钮显示“目标语言”
    langBtn.textContent = (lang === 'zh') ? 'EN' : '中';
    // 重建动态内容（文案随语言变化）
    buildRelays();
    buildScenes();
    renderRelays();
    renderScenes();
    renderStart();
  }

  // ---- 事件 ----
  startBtn.addEventListener('click', function () { setStart(!runState); });
  $('allOn').addEventListener('click', function () { allSet(true); });
  $('allOff').addEventListener('click', function () { allSet(false); });
  langBtn.addEventListener('click', function () {
    lang = (lang === 'zh') ? 'en' : 'zh';
    try { localStorage.setItem('pmu_lang', lang); } catch (e) {}
    applyLang();
  });

  // ---- 设备卡事件 ----
  var devListBtn = $('devListBtn');
  if (devListBtn) {
    devListBtn.addEventListener('click', function () {
      devListOpen = !devListOpen;
      var box = $('devList');
      if (box) box.style.display = devListOpen ? 'block' : 'none';
      if (devListOpen) {
        renderDevList();          // 先用本地快照立刻出图(不能等网络)
        refreshDevNames();        // 再后台拉一次各台的实时名字, 有变化才重绘
      }
    });
  }
  var devAddBtn = $('devAddBtn');
  if (devAddBtn) devAddBtn.addEventListener('click', addDevice);
  var devScanBtn = $('devScanBtn');
  if (devScanBtn) devScanBtn.addEventListener('click', scanLan);
  var devAddIp = $('devAddIp');
  if (devAddIp) {
    devAddIp.addEventListener('keydown', function (e) { if (e.key === 'Enter') addDevice(); });
  }

  // ---- 启动 ----
  applyLang();
  /* 语言改写完成, 放开首屏(body 初始 visibility:hidden, 见 style.css 的 body.booting)。
     不这么做的话, 英文用户会先看到 HTML 里写死的中文文案再跳变(2026-12-09 实测)。 */
  document.body.classList.remove('booting');

  /* 云端模式: 页面从公网站点打开时, 展开云端配置卡; 配置齐全就自动连。
     局域网模式(从设备 IP 打开)下这块永远 hidden, 用户体验和以前完全一致。
     ★ 2026-12-09: 服务器/账号/密码已改为常量(界面上没有输入框了), 这里只需回填设备 ID。 */
  if (cloudWanted()) {
    var cc = cloudLoadCfg();
    /* ★ 2026-12-14: **URL 的 ?dev= 优先**。
       选择层"远端连接"跳过来的是 https://.../h5/?dev=PMU-XXXX&picked=1,
       原来只从 localStorage 取设备 ID —— 如果那台手机以前连过别的机器, 这里
       填的是**旧设备 ID**, 于是订阅了 st328e/<旧ID>/state, 永远收不到本机的
       state, 12 秒后报"连接失败"(用户实测)。 */
    var _md = /[?&]dev=([^&]+)/.exec(location.search);
    if (_md) {
      try { $('cDev').value = decodeURIComponent(_md[1]).trim().toUpperCase(); } catch (e) {}
    } else if (cc.dev) {
      $('cDev').value = cc.dev;
    }

    // 设备 ID 自动转大写, 避免手输小写连不上
    $('cDev').addEventListener('input', function () {
      var v = ($('cDev').value || '').trim().toUpperCase();
      $('cDev').value = v;
    });

    var ccBox = $('cloudCfg');
    if (ccBox) ccBox.style.display = 'block';
    /* 自动连接的条件(2026-12-14 调整):
       ① picked=1 且带 dev —— 用户刚在选择层点了"远端连接", 意图明确, 立刻连;
       ② 不带 dev  —— 直接打开域名页面, 有设备 ID 就先试局域网、再走云端;
       ③ 带 dev 但没有 picked(直接分享链接) —— 不自动连, 让用户自己决定。 */
    if (/[?&]picked=1/.test(location.search) && $('cDev').value) {
      showConnMask('connecting');
      cloudConnect();
      setTimeout(function () { if (!cloud.status) showConnMask('fail'); }, 12000);
    } else if (!/[?&]dev=/.test(location.search)) {
      if ($('cDev').value) {
        tryLanFirst(function (lanOk) {
          if (!lanOk) cloudConnect();
        });
      }
    }
  }
  var cConnBtn = $('cConn');
  if (cConnBtn) {
    cConnBtn.addEventListener('click', function () {
      if (cloud.on) cloudDisconnect(); else cloudConnect();
    });
  }

  // 恢复上次选中的控制目标: '' = 本机(默认), 否则走该设备 IP
  try { devSelKey = localStorage.getItem(SELF_KEY) || ''; } catch (e) { devSelKey = ''; }
  /* ★ 2026-12-11: 存的 IP 就是当前页面自己 ⇒ 用同源, 不必绕一次 CORS。
     更要紧的是另一半情况: 设备换了 IP(DHCP 续租/换路由器), localStorage 里还是旧地址
     (实测 192.168.0.103 → 现在 192.168.2.102), 于是**所有请求都打到一个不存在的 IP**,
     表现就是"连接失败且永不恢复"。从设备页面打开时, 默认就该控制这台, 所以直接丢掉旧值。 */
  if (devSelKey && devSelKey === location.hostname) devSelKey = '';
  apiBase = devSelKey ? ('http://' + devSelKey) : '';
  loadSelf();                       // 拉本机身份(设备卡 + 设备簿置顶项 + 标题)
  /* ★ 2026-12-10: 首次刷新推迟 600ms。
     原来 app.js 一执行完就 refresh(), 此时浏览器可能还在下载图标/manifest,
     ESP 单连接下这次请求会把页面资源挤到后面, 首屏更慢。等资源都落定再请求。 */
  setTimeout(refresh, 600);
  /* ★ 2026-12-10: setInterval(固定 1500ms) 改成自适应递归调度。
     时序启动/关闭期间(seqFastUntil 未到, 或 run 正在跑)用 400ms —— 必须比 ESP 的
     1000ms 采样更快, 否则每次都会漏掉中间几路, 视觉上就是"成对变色"。
     用 refresh() 的 promise 串起来, 慢响应时不会堆叠请求(ESP 单连接扛不住并发)。 */
  /* ★ 2026-12-11: 改成函数声明(原来是立即执行的函数表达式), 这样 setStart() 能在
     "点下启动"的瞬间重排调度 —— 否则下一拍早在点按之前就定成 1500ms 了, 等到它
     醒来时继电器已经动作了好几路。每次进入都先清掉旧定时器, 保证只有一条链。 */
  function pollLoop() {
    if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
    var fast = (Date.now() < seqFastUntil) || runState;
    pollTimer = setTimeout(function () {
      pollTimer = null;
      var done = false, guard = null;
      var next = function () {
        if (done) return;
        done = true;
        if (guard) clearTimeout(guard);
        pollLoop();
      };
      /* ★ 兜底: 不管 refresh 的 promise 有没有结果, 3 秒后必须继续下一轮。
         ⚠ 必须**大于**轮询自身的超时(2.2s), 否则兜底先触发, 会叠出并发请求
         (ESP 单连接扛不住并发, 反而更慢)。只有 abort 失效(老浏览器)时它才起作用。 */
      guard = setTimeout(next, 4000);
      var p = refresh();
      if (p && p.then) p.then(next, next);
      else next();
    }, fast ? POLL_FAST : POLL_SLOW);
  }
  pollLoop();
  // 低频重拉本机身份: STA 状态/设备名变化自动生效(不用手动刷新页面)
  setInterval(loadSelf, DEV_POLL_MS);

  /* ★ 2026-12-09: 扫码打开后, **全屏**让用户选接入方式(热点 / 本地 / 远端)。
     设计要点:
       · 全屏铺满 + 用 H5 自己的主题变量(--bg/--card/--accent), 和主界面同风格;
       · 带中/英切换(与主界面共用 lang 状态, 切换后重建本层);
       · 热点/本地 = 整页跳转到设备托管的页面(HTTPS 无法 fetch HTTP, 只能跳);
       · 远端 = 留在本页走 MQTT 云端。
     设备页面(webpage.h)里也有一份同样的选择层, 所以从任何入口进来都能重选。 */
  (function () {
    var q = location.search;
    var isLanHost = /^\d{1,3}(\.\d{1,3}){3}$/.test(location.hostname || '');
    /* ★ picked=1 = 刚从选择层跳过来的, 不要再弹一次。
       为什么不能只靠 sessionStorage: 它是**按源(origin)隔离**的, github.io 与
       192.168.x.x 是两个源, 存储不共享 —— 跳过去标记就丢了, 于是又弹一次
       (2026-12-09 用户实测: 点热点/本地连接后出现第二遍选项)。 */
    /* ★ 2026-12-14: picked=1 的处理分两种入口, 不能一刀切 return。
       ① 域名页面(github.io): 这是"刚在选择层点了远端"跳过来的标记,
          **必须 return**(否则跳过去立刻又弹一层, 死循环)。
       ② 局域网 IP 页面: 新版"本地连接"已经不跳转了(直接关遮罩), 所以这里的
          picked=1 **只可能是旧版本跳转留下的残留** —— 若照样 return, 用户每次
          输 IP 都落到控制页、不弹选择层(用户实测"又跳到这页面")。
          所以 IP 页面: 抹掉参数后**继续往下走**, 该弹就弹。
       两种情况都把 picked 从地址栏删掉, 下次刷新不会再被它影响。 */
    if (/[?&]picked=1/.test(q)) {
      var _isIpEntry = /^\d{1,3}(\.\d{1,3}){3}$/.test(location.hostname || '');
      try {
        var _u = new URL(location.href);
        _u.searchParams.delete('picked');
        history.replaceState(null, '', _u.toString());
      } catch (e) {}
      if (!_isIpEntry) return;
    }
    /* ★ 2026-12-14: 分两种入口弹选择层, 内容不同。
       ① 域名页面(?dev=): 三条路全给(热点/本地/远端), 那是"从外网进来还没定"的场景;
       ② 局域网 IP(手输 STA 地址): **只给"本地连接 + 远端连接"** —— 用户已经站在
          本机页面上, 不需要再"连热点"; 但仍要能切到远端(远程控制)。
       ③ 热点 IP(192.168.4.1): 直接进控制页, 不弹 —— 连热点就是要控这台机器。 */
    var isApHost = (location.hostname === '192.168.4.1');
    var lanEntryOnly = false;              /* true = 从局域网 IP 进入, 只显示 本地/远端 */
    if (!/[?&]dev=/.test(q)) {
      if (isApHost) return;                /* 热点入口: 直接进 */
      if (!isLanHost) return;              /* 既非域名页也非 IP: 不管 */
      lanEntryOnly = true;
    }
    /* ★ 2026-12-14: 去掉"本会话只弹一次"的记忆 —— 用户要求**每次都弹**。
       (picked=1 的判断仍保留: 从选择层跳转到目标页后不能再弹, 否则死循环。) */
    var mm = /[?&]l(?:an)?=([0-9]{1,3}(?:\.[0-9]{1,3}){3})/.exec(q);
    var lan = mm ? mm[1] : (isLanHost ? location.hostname : '');
    var cfg = cloudLoadCfg();

    if (!document.getElementById('pmuSpinKf')) {
    var kf = document.createElement('style');
    kf.id = 'pmuSpinKf';
    kf.textContent = '@keyframes pmuSpin{to{transform:rotate(360deg)}}';
    document.head.appendChild(kf);
  }

  var L = {
      zh: { title: '选择接入方式', ap: '热点连接', apSub: '手机先连设备热点 8CH-PMU',
            lan: '本地连接', lanSub: '手机与设备在同一 WiFi', lanSub2: '（%s）',
            lanNo: '未检测到局域网地址',
            wan: '远端连接', wanSub: '任意网络，需输入密码',
            wanNo: '请先填写设备 ID 与密码',
            lang: 'English', tip: '扫描设备屏幕上的二维码打开本页',
            /* 方位不写"右上角/右下角": 安卓微信在右下角(用户截图实测), iOS 在右上角,
               写死任一个都会误导一半用户。只写"菜单 ⋮", 两种布局都成立。
               不写死热点 IP: 热点(192.168.4.1)与局域网(192.168.x.x)两种场景通用。 */
            wxTip: '微信内无法「添加到桌面」。点菜单 ⋮ → 在浏览器打开；' +
                   '或直接在系统浏览器输入 IP 地址打开。',
            noLanTitle: '当前网络无法访问设备',
            noLanHint: '手机不在设备的局域网内，或路由器未连接外网',
            noLanHow: '请在浏览器地址栏手动输入：',
            retry: '重新检测',
            apWaitTitle: '请连接设备热点',
            apWaitHint: '在手机 Wi-Fi 设置里连接这个热点：',
            apWaitSsid: '8CH-PMU-xxxx',
            apWaitAuto: '连上后自动进入控制页，不用再扫码' },
      en: { title: 'Select Connection', ap: 'Device Hotspot', apSub: 'Join 8CH-PMU AP first',
            lan: 'Local LAN', lanSub: 'Same WiFi as device', lanSub2: ' (%s)',
            lanNo: 'No LAN address detected',
            wan: 'Remote (Cloud)', wanSub: 'Any network, password required',
            wanNo: 'Enter device ID and password first',
            lang: '中文', tip: 'Scan the QR code on the device screen',
            wxTip: 'WeChat cannot "Add to Home Screen". Tap the menu ⋮ → ' +
                   'Open in browser; or type the IP address in your system browser.',
            noLanTitle: 'Device unreachable on this network',
            noLanHint: 'Phone is not on the device LAN, or the router is offline',
            noLanHow: 'Type this in your browser address bar:',
            retry: 'Retry',
            apWaitTitle: 'Join the device hotspot',
            apWaitHint: 'Connect to this Wi-Fi on your phone:',
            apWaitSsid: '8CH-PMU-xxxx',
            apWaitAuto: 'Opens automatically once connected' }
    };

    var mask = document.createElement('div');
    mask.id = 'pickMask';
    mask.style.cssText = 'position:fixed;left:0;top:0;right:0;bottom:0;z-index:99999;' +
      'background:var(--bg);display:flex;flex-direction:column;' +
      'padding:28px 20px 22px;box-sizing:border-box;overflow:auto;';

    /* 热点连接: 等手机连上设备热点, 连上即自动进入(不用再点、不用重扫)。
       探测目标是 192.168.4.1 —— 它在热点网段, 系统会按目标 IP 把请求路由到热点,
       即使此刻流量走的是移动数据也照样能到(Android/iOS 都按目标选择出口)。
       本页是 http, 探测不受混合内容限制; 若本页是 https 则无法探测, 只能提示手输。 */
    function waitApHotspot() {
      var url = 'http://192.168.4.1/';
      var settled = false, timer = null;
      var t = L[lang] || L.zh;

      function jump() {
        if (settled) return;
        settled = true;
        if (timer) { clearTimeout(timer); timer = null; }
        location.href = url + '?picked=1&lang=' + lang;
      }

      function probe() {
        if (settled) return;
        fetch(url + 'api/status', { mode: 'cors', cache: 'no-store' })
          .then(function (r) {
            if (settled) return;
            if (r && r.ok) jump();
            else timer = setTimeout(probe, 2000);
          })
          .catch(function () { if (!settled) timer = setTimeout(probe, 2000); });
      }

      mask.innerHTML =
        '<div style="flex:1 1 auto;display:flex;flex-direction:column;' +
        'align-items:center;justify-content:center;text-align:center;padding:20px 10px">' +
          '<div style="font-size:18px;font-weight:700;color:var(--txt);margin-bottom:6px">' +
            t.apWaitTitle + '</div>' +
          '<div style="font-size:12px;color:var(--sub);margin-bottom:16px">' +
            t.apWaitHint + '</div>' +
          '<div style="font-size:19px;font-weight:700;color:var(--accent);' +
            'letter-spacing:1px;margin-bottom:20px">' + t.apWaitSsid + '</div>' +
          '<div style="width:26px;height:26px;border:3px solid var(--card2);' +
            'border-top-color:var(--accent);border-radius:50%;' +
            'animation:pmuSpin .9s linear infinite;margin-bottom:16px"></div>' +
          '<div style="font-size:12px;color:var(--sub);line-height:1.8">' +
            t.apWaitAuto + '</div>' +
          '<button data-k="retryap" class="pickOn" style="margin-top:26px;padding:10px 28px;' +
            'border:1px solid var(--card2);border-radius:20px;background:var(--card);' +
            'color:var(--accent);font-size:14px;font-weight:600;cursor:pointer">' +
            t.retry + '</button>' +
        '</div>';
      /* https 页面探测不到 http 设备(混合内容), 只能停留在这一步给指引 */
      if (location.protocol === 'https:') return;
      timer = setTimeout(probe, 300);
    }

    /* 探测外网可达性(4 秒)。用自己站点的 favicon, no-cors 模式只关心"能不能连上",
       不读响应体 —— 离线/无外网时 fetch 会 reject, 在线时返回 opaque 即算通。 */
    function probeWan(cb) {
      var done = false;
      var t = setTimeout(function () { if (!done) { done = true; cb(false); } }, 4000);
      fetch('https://st328e.github.io/favicon.ico?_=' + Date.now(),
            { mode: 'no-cors', cache: 'no-store' })
        .then(function () { if (!done) { done = true; clearTimeout(t); cb(true); } })
        .catch(function () { if (!done) { done = true; clearTimeout(t); cb(false); } });
    }

    /* 局域网连接: 先探测设备可达性, 通了才跳; 不通就明确告诉用户在浏览器里输什么。
       为什么必须探测: 路由器断外网时, 本页(域名)是靠**移动数据**打开的, 而设备 IP
       只在局域网内可达 —— 直接跳转必然白屏, 用户完全不知道发生了什么。
       本页是 http, 探测 http://设备IP 不受混合内容限制(https 页面才会被拦, 那种
       情况无法探测, 只能直接跳)。ESP 侧带 Access-Control-Allow-Origin: *, 跨域可读。 */
    function tryLocalH5(ip) {
      var url = 'http://' + ip + '/';
      var settled = false, timer = null;

      function jump() {
        if (settled) return;
        settled = true;
        if (timer) { clearTimeout(timer); timer = null; }
        location.href = url + '?picked=1&lang=' + lang;
      }

      function showFail() {
        if (settled) return;
        settled = true;
        if (timer) { clearTimeout(timer); timer = null; }
        var t = L[lang] || L.zh;
        mask.innerHTML =
          '<div style="flex:1 1 auto;display:flex;flex-direction:column;' +
          'align-items:center;justify-content:center;text-align:center;padding:20px 8px">' +
            '<div style="font-size:17px;font-weight:700;color:#ffb400;margin-bottom:14px">' +
              t.noLanTitle + '</div>' +
            '<div style="font-size:12px;color:var(--sub);line-height:1.8">' +
              t.noLanHint + '</div>' +
            '<div style="font-size:24px;font-weight:700;color:var(--accent);' +
              'letter-spacing:1.5px;margin:18px 0">' + ip + '</div>' +
            '<div style="font-size:12px;color:var(--sub);margin-bottom:10px">' +
              t.noLanHow + '</div>' +
            '<div style="font-size:15px;font-family:ui-monospace,Menlo,Consolas,monospace;' +
              'background:var(--card);border:1px solid var(--card2);border-radius:8px;' +
              'padding:12px 16px;color:var(--txt)">' + url + '</div>' +
            '<button data-k="retry" class="pickOn" style="margin-top:26px;padding:10px 28px;' +
              'border:1px solid var(--card2);border-radius:20px;background:var(--card);' +
              'color:var(--accent);font-size:14px;font-weight:600;cursor:pointer">' +
              t.retry + '</button>' +
          '</div>';
      }

      if (location.protocol === 'https:') { jump(); return; }   // 混合内容策略: 无法探测
      timer = setTimeout(showFail, 2500);
      fetch(url + 'api/status', { mode: 'cors', cache: 'no-store' })
        .then(function (r) { if (r && r.ok) jump(); else showFail(); })
        .catch(showFail);
    }

    function render() {
      var t = L[lang] || L.zh;
      var html = '<div style="text-align:center;margin-top:18px;flex:0 0 auto">' +
        '<div style="font-size:22px;font-weight:700;color:var(--txt);letter-spacing:.5px">' +
        t.title + '</div>' +
        '<div style="font-size:12px;color:var(--sub);margin-top:8px">' + (cfg.dev || '') + '</div>' +
        '</div>';

      html += '<div style="flex:1 1 auto;display:flex;flex-direction:column;' +
              'justify-content:center;gap:14px;min-height:0">';

      var btn = 'width:100%;padding:20px 16px;border-radius:14px;box-sizing:border-box;' +
        'background:var(--card);border:1px solid var(--card2);color:var(--txt);' +
        'font-size:17px;font-weight:600;cursor:pointer;text-align:center;' +
        'box-shadow:0 2px 10px rgba(0,0,0,.18);-webkit-tap-highlight-color:transparent;' +
        'transition:background .12s ease,transform .12s ease;';
      /* 不可选的按钮: 变暗、禁用指针、按下也不给反馈 —— 用户一眼看出"这个现在用不了"。
         判定依据: 本地连接需要有局域网地址(二维码里的 lan=), 远端连接需要已存密码。 */
      var btnOff = 'width:100%;padding:20px 16px;border-radius:14px;box-sizing:border-box;' +
        'background:var(--card);border:1px solid var(--card2);color:var(--txt);' +
        'font-size:17px;font-weight:600;text-align:center;opacity:.38;' +
        'cursor:not-allowed;box-shadow:none;';

      var canLan = !!lan;
      /* 远端**总是可选**: 从设备页面点它是"跳去域名页面", 密码到那边再填;
         在域名页面点它就是直接连云端。所以不该因为"没存密码"而灰掉。 */
      var canWan = true;
      // 可选按钮的按下反馈(移动端 :active 需要这一步才生效)
      if (!document.getElementById('pickActiveCss')) {
        var st = document.createElement('style');
        st.id = 'pickActiveCss';
        st.textContent = '.pickOn:active{background:var(--card2)!important;transform:scale(.985)}';
        document.head.appendChild(st);
      }

      /* 从局域网 IP 进来时不给"热点连接" —— 用户已经在设备页面上了, 再让他去连热点
         是自相矛盾的; 这里只需要"留在本地"或"切到远端"两条路。 */
      if (!lanEntryOnly) {
        html += '<button data-k="ap" class="pickOn" style="' + btn + '">' + t.ap +
                '<div style="font-size:12px;color:var(--sub);font-weight:400;margin-top:6px">' +
                t.apSub + '</div></button>';
      }

      html += canLan
        ? ('<button data-k="lan" class="pickOn" style="' + btn + '">' + t.lan +
           '<div style="font-size:12px;color:var(--sub);font-weight:400;margin-top:6px">' +
           t.lanSub + t.lanSub2.replace('%s', lan) + '</div></button>')
        : ('<button data-k="lan" disabled style="' + btnOff + '">' + t.lan +
           '<div style="font-size:12px;color:var(--sub);font-weight:400;margin-top:6px">' +
           t.lanNo + '</div></button>');

      html += canWan
        ? ('<button data-k="wan" class="pickOn" style="' + btn + '">' + t.wan +
           '<div style="font-size:12px;color:var(--sub);font-weight:400;margin-top:6px">' +
           t.wanSub + '</div></button>')
        : ('<button data-k="wan" disabled style="' + btnOff + '">' + t.wan +
           '<div style="font-size:12px;color:var(--sub);font-weight:400;margin-top:6px">' +
           t.wanNo + '</div></button>');

      html += '</div>';

      /* ★ 2026-12-11: 微信内置浏览器**不支持"添加到桌面"**(PWA 安装), 也藏不掉地址栏。
         用户在微信里扫码后找不到入口(实测: 安卓微信底部是 ⋮ 而不是"四个点")。
         检测到微信就明确指路, 否则客户会以为是页面坏了。 */
      if (/MicroMessenger/i.test(navigator.userAgent)) {
        html += '<div style="flex:0 0 auto;margin-top:14px;padding:10px 12px;' +
          'border-radius:10px;background:rgba(255,180,0,.10);' +
          'border:1px solid rgba(255,180,0,.35);color:var(--sub);' +
          'font-size:12px;line-height:1.7;text-align:left">' + t.wxTip + '</div>';
      }

      html += '<div style="flex:0 0 auto;text-align:center;padding-top:16px">' +
        '<button data-k="lang" style="padding:8px 18px;border:1px solid var(--card2);' +
        'border-radius:18px;background:transparent;color:var(--accent);font-size:13px;' +
        'cursor:pointer">' + t.lang + '</button></div>';

      mask.innerHTML = html;
    }

    mask.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button') : null;
      if (!b) return;
      var k = b.getAttribute('data-k');
      /* 无 data-k 的按钮(例如失败提示里的重试)不能被当成"远端连接"处理 */
      if (!k) return;
      if (k === 'retry')   { render(); tryLocalH5(lan); return; }
      if (k === 'retryap') { waitApHotspot(); return; }
      if (k === 'lang') {
        lang = (lang === 'zh') ? 'en' : 'zh';
        try { localStorage.setItem('pmu_lang', lang); } catch (err) {}
        /* ★ 2026-12-09: 必须同时刷新主界面 —— 原来只重建了选择层, 用户点"远端"
           留在本页时, 下面的控制界面还是旧语言(用户实测)。applyLang() 会把所有
           T() 文本重设一遍; 跳转到设备页面的场景则由新页面读 localStorage 自动生效。 */
        applyLang();
        render();
        return;
      }
      sessionStorage.setItem('pick_done', '1');
      if (k === 'ap') {
        /* ★ 2026-12-14: 不再"直接跳转", 改成**等手机连上热点后自动跳**。
           为什么: 微信扫码时手机通常还没连热点(微信要靠移动数据才能把本页打开,
           热点无外网)。原来的流程是"点热点连接 → 跳一个不存在的地址 → 失败 →
           用户自己回头去连热点 → 再点一次", 用户实测"要绕一圈"。
           现在: 页面自己每 2 秒探测 192.168.4.1(目标在热点网段, 系统会按目标 IP
           把请求路由到热点, 与当前走移动数据无关), 一探测通就立刻跳进去。 */
        waitApHotspot();
        return;
      }
      if (k === 'lan') {
        /* 从局域网 IP 进来的: 当前页就是本地, 关掉选择层即可, 不用再跳一次
           (跳 http://同一IP/ 只是白白刷新一遍, 还会丢当前界面状态)。 */
        if (lanEntryOnly) {
          if (mask.parentNode) mask.parentNode.removeChild(mask);
          return;
        }
        /* ★ 2026-12-14: 局域网连接**先探测再跳转**。
           为什么: 路由器断外网时, 页面(域名)是靠移动数据打开的, 而设备 IP 只在
           局域网内可达 —— 直接跳转必然白屏, 用户不知道发生了什么(用户实测:
           "无网络时点本地连接打不开, 只能自己在浏览器输 IP, 很晕")。
           现在探测 2.5 秒, 不通就明确给出该输什么地址(含当前 IP 大字显示)。 */
        tryLocalH5(lan);
        return;
      }
      // 远端: 设备页面 → 跳到外网域名页面; 已经在域名页面 → 先探外网再连云端
      if (!/github\.io$/.test(location.hostname)) {
        /* ★ 2026-12-14: **不要先移除遮罩**。
           原来先 removeChild 再跳转, 用户会看到"当前页闪一下"(以为是跳到本地 H5,
           然后才跳外网 —— 实测反馈"点远端还是会跳到本地H5再跳到外网H5")。
           遮罩一直盖着, 直接跳走, 视觉上就是"点完 → 新页面", 没有中间态。
           设备 ID 优先用 URL 带来的, 否则用 /api/device 拿到的本机身份。 */
        var _d = cfg.dev || (selfDev && selfDev.id) || '';
        location.href = 'https://st328e.github.io/h5/?dev=' +
                        encodeURIComponent(_d) + '&picked=1';
        return;
      }
      if (mask.parentNode) mask.parentNode.removeChild(mask);
      if (cfg.dev && cfg.user && cfg.pass) {
        /* ★ 2026-12-14: 连接前**先探外网**(4 秒), 不通立刻报"无网络"。
           原来直接 cloudConnect(), 路由器不接外网时要等 MQTT 12 秒超时才报错,
           用户对着"连接中"干等(实测: 不接外网的路由器上点远端一直转)。
           探测用自己站点的 favicon(no-cors 不读内容, 只要网络能到就算通),
           这样不依赖第三方域名, 也不会被 CORS 拦。 */
        showConnMask('connecting');
        probeWan(function (ok) {
          if (!ok) { showConnMask('nonet'); return; }
          cloudConnect();
          setTimeout(function () {
            if (!cloud.status) showConnMask('fail');
          }, 10000);
        });
        /* ★ 判据必须是"收到设备 state", 不是 cli.connected ——
           MQTT 连上 EMQX 只说明**服务器**通了, 设备关掉远程控制时照样能连上 broker,
           于是永远等不到 state, 界面却以为连好了(2026-12-09 用户实测: 12 秒没报错)。
           cloud.status 只在 cloudApplyState() 里赋值, 拿到它就是真收到设备数据了。 */
        setTimeout(function () {
          if (!cloud.status) showConnMask('fail');
        }, 12000);
      } else {
        cloudStatus('请填写设备 ID 与密码后连接');
      }
    });

    render();
    document.body.appendChild(mask);
    /* ★ 选择层没选之前把主界面藏起来: 否则会先闪一下控制界面再被盖住,
       用户看到"先出现 H5 控制界面, 然后才出现选项"(2026-12-09 实测)。 */
    document.body.classList.add('picking');
    function uncloak() { document.body.classList.remove('picking'); }
    mask.addEventListener('click', function (e) {
      if (e.target.closest && e.target.closest('button')) uncloak();
    }, true);
  })();
})();
