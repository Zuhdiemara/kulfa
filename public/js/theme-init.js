// Applies the saved look before the page paints (no flash). Classic script, same origin (CSP script-src 'self').
(function () {
  var t = null;
  try { t = localStorage.getItem('kulfa_theme'); } catch (e) { /* storage blocked: use the system preference */ }
  if (!t) t = window.matchMedia && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'aurora';
  document.documentElement.setAttribute('data-theme', t);
})();
