/*
 * Aplica el último tema guardado antes de pintar para evitar un destello claro.
 *
 * Vive como archivo propio (y no como script en línea) para que la política CSP
 * de Pliego pueda prohibir scripts en línea. Es un archivo estático: no contiene
 * datos de usuario ni accede a la red.
 */
(function () {
  try {
    var theme = window.localStorage.getItem('folio.theme');
    if (theme === 'light' || theme === 'dark' || theme === 'sepia') {
      document.documentElement.dataset.theme = theme;
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) {
        meta.setAttribute('content', theme === 'dark' ? '#111413' : theme === 'sepia' ? '#EFE2CB' : '#F4EFE6');
      }
    }
  } catch (error) {
    /* localStorage puede estar bloqueado; se usará el tema claro. */
  }
})();
