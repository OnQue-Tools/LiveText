'use strict';

document.querySelectorAll('.mode-card').forEach(card => {
  card.addEventListener('click', () => {
    const mode = card.dataset.mode;
    const remember = document.getElementById('remember-cb').checked;
    window.electronAPI.selectStartupMode(mode, remember);
  });
});
