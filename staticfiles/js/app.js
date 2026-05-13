/* ═══════════════════════════════════════════════
   StudyFlow — app.js
   Hidden encrypted realtime chat + study planner UI
   AES encryption via CryptoJS
   WebSocket via Django Channels
   ═══════════════════════════════════════════════ */

'use strict';

/* ── ENCRYPTION CONFIG ──────────────────────── */
// Shared secret — never exposed to users
const _K = 'sp!@#2k24$hidden$chat$nova$2006!xZ';

function encrypt(plaintext) {
  return CryptoJS.AES.encrypt(plaintext, _K).toString();
}

function decrypt(ciphertext) {
  try {
    const bytes = CryptoJS.AES.decrypt(ciphertext, _K);
    return bytes.toString(CryptoJS.enc.Utf8) || null;
  } catch {
    return null;
  }
}

/* ── UNIQUE SESSION ID ──────────────────────── */
// Identifies "self" messages for bubble alignment
const SESSION_ID = Math.random().toString(36).slice(2, 10);

/* ── SECRET COMMANDS ────────────────────────── */
const CMD_OPEN  = '2006';
const CMD_HIDE  = '0000';
const CMD_CLEAR = '1999';

/* ── STATE ──────────────────────────────────── */
let chatOpen    = false;
let ws          = null;
let autoHideTimer = null;
let autoHideSeconds = 60;
let autoHideInterval = null;
let typingTimer = null;
let isTyping    = false;
let taskCount   = 0;

/* ══════════════════════════════════════════════
   STUDY PLANNER — UI
   ══════════════════════════════════════════════ */

/* ── DATE BADGE ─────────────────────────────── */
function initDateBadge() {
  const el = document.getElementById('dateBadge');
  const now = new Date();
  const opts = { weekday: 'short', month: 'short', day: 'numeric' };
  el.textContent = now.toLocaleDateString('en-IN', opts);
}

/* ── TIME OF DAY GREETING ───────────────────── */
function initGreeting() {
  const h = new Date().getHours();
  const el = document.getElementById('timeOfDay');
  if (h < 12)      el.textContent = 'morning';
  else if (h < 17) el.textContent = 'afternoon';
  else             el.textContent = 'evening';
}

/* ── QUOTE ROTATION ─────────────────────────── */
const QUOTES = [
  '"The secret of getting ahead is getting started."',
  '"Success is the sum of small efforts repeated day in and day out."',
  '"Don\'t wish it were easier. Wish you were better."',
  '"Focus on being productive instead of busy."',
  '"Push yourself, because no one else is going to do it for you."',
  '"Great things never come from comfort zones."',
  '"Study hard, for the well is deep and our brains are shallow."',
];

function initQuote() {
  const el = document.getElementById('quoteText');
  el.textContent = QUOTES[Math.floor(Math.random() * QUOTES.length)];
}

/* ── THEME TOGGLE ───────────────────────────── */
function initTheme() {
  const btn  = document.getElementById('themeToggle');
  const icon = document.getElementById('themeIcon');
  const html = document.documentElement;

  const saved = localStorage.getItem('sp-theme') || 'dark';
  html.setAttribute('data-theme', saved);
  icon.textContent = saved === 'dark' ? '🌙' : '☀️';

  btn.addEventListener('click', () => {
    const current = html.getAttribute('data-theme');
    const next    = current === 'dark' ? 'light' : 'dark';
    html.setAttribute('data-theme', next);
    icon.textContent = next === 'dark' ? '🌙' : '☀️';
    localStorage.setItem('sp-theme', next);
  });
}

/* ── POMODORO TIMER ─────────────────────────── */
let pomoRunning = false;
let pomoTotal   = 25 * 60;
let pomoLeft    = pomoTotal;
let pomoInterval = null;
let pomoSession  = 1;

function formatTime(s) {
  const m = Math.floor(s / 60);
  const ss = s % 60;
  return `${String(m).padStart(2,'0')}:${String(ss).padStart(2,'0')}`;
}

function updatePomoDisplay() {
  document.getElementById('pomoTime').textContent = formatTime(pomoLeft);
  const pct = (pomoTotal - pomoLeft) / pomoTotal;
  document.getElementById('pomoBar').style.width = (pct * 100) + '%';
}

function stopPomo() {
  clearInterval(pomoInterval);
  pomoRunning = false;
  document.getElementById('pomoToggle').textContent = 'Start';
}

function startPomo() {
  pomoRunning = true;
  document.getElementById('pomoToggle').textContent = 'Pause';
  pomoInterval = setInterval(() => {
    if (pomoLeft <= 0) {
      stopPomo();
      showToast('🍅 Focus session complete! Take a break.');
      if (pomoSession < 4) pomoSession++;
      else pomoSession = 1;
      document.getElementById('pomoSession').textContent =
        `Session ${pomoSession} of 4`;
      return;
    }
    pomoLeft--;
    updatePomoDisplay();
  }, 1000);
}

function initPomodoro() {
  document.getElementById('pomoToggle').addEventListener('click', () => {
    if (pomoRunning) stopPomo();
    else startPomo();
  });

  document.getElementById('pomoReset').addEventListener('click', () => {
    stopPomo();
    pomoLeft = pomoTotal;
    updatePomoDisplay();
  });

  document.getElementById('pomoSkip').addEventListener('click', () => {
    stopPomo();
    pomoLeft = 0;
    updatePomoDisplay();
  });

  document.querySelectorAll('.pomo-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.pomo-tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      const mins = parseInt(tab.dataset.mins);
      stopPomo();
      pomoTotal = mins * 60;
      pomoLeft  = pomoTotal;
      document.getElementById('pomoBar').style.width = '0%';
      updatePomoDisplay();
    });
  });

  updatePomoDisplay();
}

/* ── GOALS ──────────────────────────────────── */
function updateGoals() {
  const checks = document.querySelectorAll('.goal-check');
  let done = 0;
  checks.forEach(c => { if (c.checked) done++; });
  document.getElementById('goalCount').textContent = `${done}/${checks.length}`;

  // Update progress ring
  const pct = Math.round((done / checks.length) * 100);
  document.getElementById('dailyPct').textContent = pct + '%';
  const circumference = 2 * Math.PI * 50; // r=50
  const offset = circumference - (pct / 100) * circumference;
  document.getElementById('dailyRing').style.strokeDashoffset = offset;
}

function injectSVGGradient() {
  const svgNS = 'http://www.w3.org/2000/svg';
  const defs = document.createElementNS(svgNS, 'defs');
  const grad = document.createElementNS(svgNS, 'linearGradient');
  grad.setAttribute('id', 'ringGrad');
  grad.setAttribute('x1', '0%'); grad.setAttribute('y1', '0%');
  grad.setAttribute('x2', '100%'); grad.setAttribute('y2', '100%');
  const s1 = document.createElementNS(svgNS, 'stop');
  s1.setAttribute('offset', '0%'); s1.setAttribute('stop-color', '#6c8bef');
  const s2 = document.createElementNS(svgNS, 'stop');
  s2.setAttribute('offset', '100%'); s2.setAttribute('stop-color', '#a78bfa');
  grad.appendChild(s1); grad.appendChild(s2);
  defs.appendChild(grad);
  document.querySelector('.progress-ring').prepend(defs);
}

/* ── TASKS ──────────────────────────────────── */
function addTask(text) {
  const list = document.getElementById('taskList');
  const empty = list.querySelector('.task-empty');
  if (empty) empty.remove();

  const item = document.createElement('div');
  item.className = 'task-item';
  item.innerHTML = `
    <input type="checkbox" class="task-item-check" onchange="this.nextElementSibling.style.textDecoration=this.checked?'line-through':'none'">
    <span class="task-item-text">${escapeHtml(text)}</span>
    <button class="task-item-del" onclick="this.parentElement.remove(); updateTaskBadge();" title="Delete">✕</button>
  `;
  list.appendChild(item);
  taskCount++;
  updateTaskBadge();
}

function updateTaskBadge() {
  const count = document.querySelectorAll('.task-item').length;
  document.getElementById('taskBadge').textContent =
    count === 0 ? '0 tasks' : `${count} task${count > 1 ? 's' : ''}`;
  taskCount = count;
}

function escapeHtml(text) {
  const d = document.createElement('div');
  d.textContent = text;
  return d.innerHTML;
}

/* ── TASK INPUT — SECRET HANDLER ────────────── */
function initTaskInput() {
  const input = document.getElementById('taskInput');
  const btn   = document.getElementById('taskAddBtn');

  function handleInput() {
    const val = input.value.trim();
    if (!val) return;

    if (val === CMD_OPEN) {
      input.value = '';
      openChat();
      return;
    }

    if (val === CMD_HIDE) {
      input.value = '';
      closeChat(true);
      return;
    }

    if (val === CMD_CLEAR) {
      input.value = '';
      clearMessages();
      return;
    }

    // Normal task
    addTask(val);
    input.value = '';
    showToast('✅ Task added successfully');
  }

  btn.addEventListener('click', handleInput);
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') handleInput();
  });
}

/* ── NOTES ──────────────────────────────────── */
function initNotes() {
  const area  = document.getElementById('notesArea');
  const chars = document.getElementById('noteChars');
  const saved = document.getElementById('notesSaved');

  // Load saved notes
  const storedNotes = sessionStorage.getItem('sp-notes') || '';
  area.value = storedNotes;
  chars.textContent = storedNotes.length + ' chars';

  let saveTimer;
  area.addEventListener('input', () => {
    chars.textContent = area.value.length + ' chars';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      sessionStorage.setItem('sp-notes', area.value);
      saved.textContent = 'Saved';
      setTimeout(() => { saved.textContent = ''; }, 1500);
    }, 800);
  });

  document.getElementById('clearNotes').addEventListener('click', () => {
    area.value = '';
    chars.textContent = '0 chars';
    sessionStorage.removeItem('sp-notes');
    showToast('📝 Notes cleared');
  });
}

/* ── FAKE NOTIFICATIONS ─────────────────────── */
const FAKE_NOTIFS = [
  'Study Reminder Updated',
  'Pomodoro Session Logged',
  'Daily Goal Synced',
  'Notes Auto-Saved',
  'Focus Streak: 3 sessions!',
  'Schedule Updated',
];

function showToast(msg) {
  const toast = document.getElementById('toastNotif');
  document.getElementById('toastText').textContent = msg;
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 3000);
}

function startFakeNotifs() {
  const intervals = [8000, 22000, 40000, 65000];
  intervals.forEach(delay => {
    setTimeout(() => {
      if (!chatOpen) {
        const msg = FAKE_NOTIFS[Math.floor(Math.random() * FAKE_NOTIFS.length)];
        showToast('🔔 ' + msg);
      }
    }, delay);
  });
}

/* ══════════════════════════════════════════════
   HIDDEN CHAT — WEBSOCKET + ENCRYPTION
   ══════════════════════════════════════════════ */

/* ── WEBSOCKET CONNECTION ───────────────────── */
function connectWebSocket() {
  if (ws && ws.readyState === WebSocket.OPEN) return;

  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
  const url   = `${proto}://${window.location.host}/ws/study/`;

  ws = new WebSocket(url);

  ws.onopen = () => {
    setConnectStatus(true);
  };

  ws.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);

      if (data.type === 'system') {
        const count = data.count;
        const dot   = document.getElementById('chatStatusDot');
        dot.className = count >= 2 ? 'chat-status-dot online' : 'chat-status-dot';
        return;
      }

      if (data.type === 'message') {
        // Server relays encrypted ciphertext — decrypt client-side
        const plain = decrypt(data.message);
        if (!plain) return;

        // Handle typing signal
        if (plain.startsWith('__TYPING__')) {
          if (!data.is_self) showTyping();
          return;
        }
        if (plain.startsWith('__STOPTYPING__')) {
          if (!data.is_self) hideTyping();
          return;
        }

        // Regular message
        if (!data.is_self) {
          appendMessage(plain, false);
        }
      }
    } catch { /* ignore malformed */ }
  };

  ws.onclose = (e) => {
    setConnectStatus(false);
    // If closed with code 4001 → room full
    if (e.code === 4001) {
      appendSystemNote('⚠ Session full. Only 2 users allowed.');
    }
    ws = null;
  };

  ws.onerror = () => {
    setConnectStatus(false);
  };
}

function setConnectStatus(connected) {
  const bar  = document.getElementById('chatConnectBar');
  const text = document.getElementById('connectText');
  if (connected) {
    bar.classList.add('connected');
    text.textContent = 'Secure channel active';
  } else {
    bar.classList.remove('connected');
    text.textContent = 'Reconnecting...';
  }
}

/* ── SEND MESSAGE ───────────────────────────── */
function sendMessage(plain) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  if (!plain.trim()) return;

  const cipher = encrypt(plain.trim());
  ws.send(JSON.stringify({
    message:   cipher,
    sender_id: SESSION_ID,
  }));

  // Show own message instantly
  appendMessage(plain.trim(), true);
}

/* ── TYPING SIGNAL ──────────────────────────── */
function sendTypingSignal(isTypingNow) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  const signal = encrypt(isTypingNow ? '__TYPING__' : '__STOPTYPING__');
  ws.send(JSON.stringify({ message: signal, sender_id: SESSION_ID }));
}

function showTyping() {
  const el = document.getElementById('typingIndicator');
  el.classList.add('show');
  clearTimeout(typingTimer);
  typingTimer = setTimeout(hideTyping, 3000);
}

function hideTyping() {
  document.getElementById('typingIndicator').classList.remove('show');
}

/* ── MESSAGES DOM ───────────────────────────── */
function appendMessage(text, isSelf) {
  const msgs   = document.getElementById('chatMessages');
  const noMsg  = document.getElementById('chatNoMsg');
  if (noMsg) noMsg.remove();

  const now    = new Date();
  const time   = now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });

  const bubble = document.createElement('div');
  bubble.className = `msg-bubble ${isSelf ? 'self' : 'other'}`;
  bubble.innerHTML = `
    <div>${escapeHtml(text)}</div>
    <div class="msg-time">${time}</div>
  `;
  msgs.appendChild(bubble);
  msgs.scrollTop = msgs.scrollHeight;

  // Reset auto-hide timer on activity
  resetAutoHide();
}

function appendSystemNote(text) {
  const msgs = document.getElementById('chatMessages');
  const el   = document.createElement('div');
  el.style.cssText = 'text-align:center;font-size:11px;color:var(--text-3);padding:6px 0;font-family:var(--mono)';
  el.textContent = text;
  msgs.appendChild(el);
  msgs.scrollTop = msgs.scrollHeight;
}

function clearMessages() {
  const msgs  = document.getElementById('chatMessages');
  msgs.innerHTML = `
    <div class="chat-no-msg" id="chatNoMsg">
      <div class="no-msg-icon">🔐</div>
      <p>Secure channel active</p>
      <small>Messages disappear on close</small>
    </div>`;
  showToast('🔔 Study Reminder Updated');
}

/* ── AUTO-HIDE TIMER ────────────────────────── */
function startAutoHide() {
  autoHideSeconds = 60;
  updateTimerDisplay();

  clearInterval(autoHideInterval);
  autoHideInterval = setInterval(() => {
    autoHideSeconds--;
    updateTimerDisplay();
    if (autoHideSeconds <= 0) {
      clearInterval(autoHideInterval);
      closeChat(false);
    }
  }, 1000);
}

function resetAutoHide() {
  autoHideSeconds = 60;
  updateTimerDisplay();
}

function updateTimerDisplay() {
  const el = document.getElementById('chatTimer');
  el.textContent = autoHideSeconds + 's';
  if (autoHideSeconds <= 15) el.classList.add('urgent');
  else el.classList.remove('urgent');
}

function stopAutoHide() {
  clearInterval(autoHideInterval);
}

/* ── OPEN CHAT ──────────────────────────────── */
function openChat() {
  chatOpen = true;

  const overlay = document.getElementById('chatOverlay');
  const app     = document.getElementById('app');

  overlay.classList.add('active');
  app.classList.add('blurred');

  // Focus chat input after animation
  setTimeout(() => {
    document.getElementById('chatInput').focus();
  }, 400);

  // Connect WebSocket
  connectWebSocket();

  // Start auto-hide countdown
  startAutoHide();

  // Change tab title briefly then revert
  document.title = 'Study Planner';
}

/* ── CLOSE CHAT ─────────────────────────────── */
function closeChat(emergency = false) {
  chatOpen = false;
  stopAutoHide();

  const overlay = document.getElementById('chatOverlay');
  const app     = document.getElementById('app');
  const panel   = document.getElementById('chatPanel');

  if (emergency) {
    panel.classList.add('emergency-hide');
    setTimeout(() => {
      overlay.classList.remove('active');
      app.classList.remove('blurred');
      panel.classList.remove('emergency-hide');
    }, 300);
  } else {
    overlay.classList.remove('active');
    app.classList.remove('blurred');
  }

  // Disconnect WebSocket on close (messages not stored)
  if (ws) {
    ws.close();
    ws = null;
  }

  // Clear messages from DOM (ephemeral)
  clearMessages();

  // Reset connect bar
  setConnectStatus(false);
  document.getElementById('chatStatusDot').className = 'chat-status-dot';

  showToast('🔔 Study Reminder Updated');
}

/* ── CHAT INPUT HANDLER ─────────────────────── */
function initChatInput() {
  const input = document.getElementById('chatInput');
  const btn   = document.getElementById('chatSendBtn');

  function handleSend() {
    const val = input.value.trim();
    if (!val) return;

    // Secret commands inside chat too
    if (val === CMD_HIDE)  { input.value = ''; closeChat(true); return; }
    if (val === CMD_CLEAR) { input.value = ''; clearMessages(); return; }

    sendMessage(val);
    input.value = '';
    sendTypingSignal(false);
    isTyping = false;
  }

  btn.addEventListener('click', handleSend);

  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); }
  });

  // Typing indicator
  let typingDebounce;
  input.addEventListener('input', () => {
    if (!isTyping && input.value.length > 0) {
      isTyping = true;
      sendTypingSignal(true);
    }
    clearTimeout(typingDebounce);
    typingDebounce = setTimeout(() => {
      if (isTyping) {
        isTyping = false;
        sendTypingSignal(false);
      }
    }, 1500);

    if (input.value.length === 0 && isTyping) {
      isTyping = false;
      sendTypingSignal(false);
    }
  });

  // Close button
  document.getElementById('chatCloseBtn').addEventListener('click', () => {
    closeChat(false);
  });
}

/* ── KEYBOARD SHORTCUT: EMERGENCY HIDE ─────── */
// ESC also hides if chat is open
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && chatOpen) {
    closeChat(true);
  }
});

/* ══════════════════════════════════════════════
   INIT — Boot all modules
   ══════════════════════════════════════════════ */
document.addEventListener('DOMContentLoaded', () => {
  injectSVGGradient();
  initDateBadge();
  initGreeting();
  initQuote();
  initTheme();
  initPomodoro();
  initTaskInput();
  initNotes();
  initChatInput();
  updateGoals();
  startFakeNotifs();
});
