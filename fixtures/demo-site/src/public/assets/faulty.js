(function () {
  console.error('Demo checkout widget failed to initialize: missing configuration key "STORE_ID".');
  const widgetStatus = document.getElementById('widget-status');
  if (widgetStatus) {
    widgetStatus.textContent = 'Checkout widget reported an initialization console error.';
  }
})();
