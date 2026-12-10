(function () {
  try {
    var saved = localStorage.getItem('pokebinder-theme');
    var dark =
      saved === 'dark' ||
      (saved !== 'light' &&
        window.matchMedia &&
        window.matchMedia('(prefers-color-scheme: dark)').matches);
    if (dark) document.documentElement.classList.add('dark');
  } catch (e) {
    // Ignore storage access errors
  }
})();
