(function () {
  var params = new URLSearchParams(window.location.search);
  var token = (params.get('token') || '').trim();

  var loadingEl = document.getElementById('loading-state');
  var invalidEl = document.getElementById('invalid-state');
  var invalidMsgEl = document.getElementById('invalid-message');
  var formStateEl = document.getElementById('form-state');
  var successEl = document.getElementById('success-state');
  var maskedEmailEl = document.getElementById('masked-email');
  var formEl = document.getElementById('reset-form');
  var passwordInput = document.getElementById('new-password');
  var confirmInput = document.getElementById('confirm-password');
  var formErrorEl = document.getElementById('form-error');
  var submitBtn = document.getElementById('submit-btn');

  var rules = {
    len: { label: '8+ characters', test: function (p) { return p.length >= 8; } },
    upper: { label: 'Uppercase letter', test: function (p) { return /[A-Z]/.test(p); } },
    lower: { label: 'Lowercase letter', test: function (p) { return /[a-z]/.test(p); } },
    num: { label: 'Number', test: function (p) { return /[0-9]/.test(p); } },
    special: { label: 'Special character', test: function (p) { return /[^A-Za-z0-9]/.test(p); } },
  };

  function showOnly(el) {
    loadingEl.classList.add('hidden');
    invalidEl.classList.add('hidden');
    formStateEl.classList.add('hidden');
    successEl.classList.add('hidden');
    el.classList.remove('hidden');
  }

  function showError(msg) {
    formErrorEl.textContent = msg;
    formErrorEl.classList.remove('hidden');
  }

  function clearError() {
    formErrorEl.textContent = '';
    formErrorEl.classList.add('hidden');
  }

  document.querySelectorAll('.toggle-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var target = document.getElementById(btn.getAttribute('data-target'));
      if (!target) return;
      var isHidden = target.type === 'password';
      target.type = isHidden ? 'text' : 'password';
      btn.textContent = isHidden ? 'Hide' : 'Show';
    });
  });

  passwordInput.addEventListener('input', function () {
    var val = passwordInput.value;
    Object.keys(rules).forEach(function (key) {
      var node = document.querySelector('[data-rule="' + key + '"]');
      if (!node) return;
      var ok = rules[key].test(val);
      node.textContent = (ok ? '[x] ' : '[ ] ') + rules[key].label;
      if (ok) node.classList.add('passed');
      else node.classList.remove('passed');
    });
  });

  async function validateToken() {
    if (!token) {
      invalidMsgEl.textContent = 'Missing password reset token. Please request a new reset link.';
      showOnly(invalidEl);
      return;
    }

    try {
      var res = await fetch('/api/auth/reset-password/validate?token=' + encodeURIComponent(token));
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok || !data.success) {
        invalidMsgEl.textContent = data.message || 'This password reset link is invalid or has expired.';
        showOnly(invalidEl);
        return;
      }
      if (data.data && data.data.email) {
        maskedEmailEl.textContent = data.data.email;
      }
      showOnly(formStateEl);
    } catch {
      invalidMsgEl.textContent = 'Unable to verify reset token right now. Please try again later.';
      showOnly(invalidEl);
    }
  }

  formEl.addEventListener('submit', async function (e) {
    e.preventDefault();
    clearError();

    var pw = passwordInput.value;
    var confirm = confirmInput.value;

    var failed = Object.keys(rules).find(function (k) { return !rules[k].test(pw); });
    if (failed) {
      showError('Password requirement not met: ' + rules[failed].label + '.');
      return;
    }
    if (pw !== confirm) {
      showError('Passwords do not match.');
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Updating...';

    try {
      var res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: token, password: pw }),
      });
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok || !data.success) {
        showError(data.message || 'Unable to reset password.');
        return;
      }
      showOnly(successEl);
    } catch {
      showError('Network error while resetting password. Please try again.');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Reset Password';
    }
  });

  validateToken();
})();
