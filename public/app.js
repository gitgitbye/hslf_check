(() => {
  const ID_LENGTH = 7;
  const RESET_AFTER_MS = 2000;

  const digits = Array.from(document.querySelectorAll('.digit'));
  const keypad = document.getElementById('keypad');
  const hint = document.getElementById('hint');
  const status = document.getElementById('status');
  const overlay = document.getElementById('overlay');
  const modal = document.getElementById('modal');
  const modalIcon = document.getElementById('modalIcon');
  const modalTitle = document.getElementById('modalTitle');
  const modalSub = document.getElementById('modalSub');

  let buffer = '';
  let locked = false;
  let resetTimer = null;

  function render() {
    digits.forEach((el, i) => {
      el.textContent = buffer[i] || '';
      el.classList.toggle('filled', i < buffer.length);
      el.classList.toggle('cursor', i === buffer.length && !locked);
    });
  }

  function setStatus(text, kind) {
    status.textContent = text || '';
    status.className = 'status' + (kind ? ' ' + kind : '');
  }

  function pressKey(k) {
    if (locked) return;
    if (k === 'back') {
      buffer = buffer.slice(0, -1);
      setStatus('');
      render();
      return;
    }
    if (k === 'clear') {
      buffer = '';
      setStatus('');
      render();
      return;
    }
    if (!/^[0-9]$/.test(k)) return;
    if (buffer.length >= ID_LENGTH) return;
    buffer += k;
    render();
    if (buffer.length === ID_LENGTH) submit();
  }

  async function submit() {
    locked = true;
    render();
    setStatus('전송 중…');
    try {
      const res = await fetch('/api/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employee_id: buffer }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        showModal({
          kind: 'ok',
          icon: '✓',
          title: '입력되었습니다',
          sub: data.duplicate
            ? `사번 ${data.employee_id} (중복 입력 기록됨)`
            : `사번 ${data.employee_id}${data.name ? ' · ' + data.name : ''}`,
        });
      } else if (res.status === 403) {
        showModal({
          kind: 'error',
          icon: '✕',
          title: '대상자가 아닙니다',
          sub: '행사 참여 대상 사번이 아닙니다.',
        });
      } else if (res.status === 400) {
        showModal({
          kind: 'warn',
          icon: '!',
          title: '입력 오류',
          sub: data.message || '사번 형식을 확인해 주세요.',
        });
      } else {
        showModal({
          kind: 'error',
          icon: '✕',
          title: '오류가 발생했습니다',
          sub: data.message || '잠시 후 다시 시도해 주세요.',
        });
      }
    } catch (e) {
      showModal({
        kind: 'error',
        icon: '✕',
        title: '네트워크 오류',
        sub: '연결을 확인해 주세요.',
      });
    } finally {
      scheduleReset();
    }
  }

  function showModal({ kind, icon, title, sub }) {
    modal.classList.remove('error', 'warn');
    if (kind === 'error') modal.classList.add('error');
    if (kind === 'warn') modal.classList.add('warn');
    modalIcon.textContent = icon;
    modalTitle.textContent = title;
    modalSub.textContent = sub || '';
    overlay.hidden = false;
  }

  function hideModal() { overlay.hidden = true; }

  function scheduleReset() {
    clearTimeout(resetTimer);
    resetTimer = setTimeout(() => {
      hideModal();
      buffer = '';
      locked = false;
      setStatus('');
      render();
    }, RESET_AFTER_MS);
  }

  keypad.addEventListener('click', (e) => {
    const btn = e.target.closest('.key');
    if (!btn) return;
    pressKey(btn.dataset.k);
    btn.classList.add('is-pressed');
    setTimeout(() => btn.classList.remove('is-pressed'), 90);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key >= '0' && e.key <= '9') { pressKey(e.key); flashKey(e.key); }
    else if (e.key === 'Backspace') { pressKey('back'); flashKey('back'); }
    else if (e.key === 'Escape' || e.key === 'Delete') { pressKey('clear'); flashKey('clear'); }
    else if (e.key === 'Enter') {
      if (buffer.length === ID_LENGTH && !locked) submit();
    }
  });

  function flashKey(k) {
    const btn = keypad.querySelector(`.key[data-k="${k}"]`);
    if (!btn) return;
    btn.classList.add('is-pressed');
    setTimeout(() => btn.classList.remove('is-pressed'), 90);
  }

  render();
})();
