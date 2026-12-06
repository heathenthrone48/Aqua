(() => {
  const id = 'G-5TC9CZ7L26';
  const preference = 'neerbeku-analytics';
  if (!['neerbeku.com', 'www.neerbeku.com'].includes(location.hostname)) return;
  let choice;
  try { choice = localStorage.getItem(preference); } catch {}
  let started = false;

  function startAnalytics() {
    if (started) return;
    started = true;
    window['ga-disable-' + id] = false;
    window.dataLayer = window.dataLayer || [];
    function gtag() { window.dataLayer.push(arguments); }
    gtag('js', new Date());
    gtag('config', id, {
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
      page_location: location.origin + location.pathname,
      page_referrer: document.referrer ? new URL(document.referrer).origin + '/' : ''
    });
    const tag = document.createElement('script');
    tag.async = true;
    tag.src = 'https://www.googletagmanager.com/gtag/js?id=' + id;
    document.head.append(tag);
  }

  const footer = document.querySelector('footer') || document.body;
  const settings = document.createElement('details');
  settings.className = 'analytics-settings';
  const label = document.createElement('summary');
  label.textContent = 'Analytics preferences';
  const panel = document.createElement('div');
  panel.className = 'analytics-choice';
  const message = document.createElement('p');
  message.textContent = 'Allow analytics cookies to help us understand visits to NeerBeku?';

  const buttons = document.createElement('div');
  for (const [value, title] of [['no', 'Decline'], ['yes', 'Allow analytics']]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = title;
    button.addEventListener('click', () => {
      choice = value;
      try { localStorage.setItem(preference, value); } catch {}
      if (value === 'yes') startAnalytics();
      else window['ga-disable-' + id] = true;
      panel.classList.remove('analytics-prompt');
      settings.open = false;
      label.focus();
    });
    buttons.append(button);
  }

  panel.append(message, buttons);
  settings.append(label, panel);
  footer.append(settings);
  if (choice === 'yes') startAnalytics();
  if (choice !== 'yes' && choice !== 'no') {
    settings.open = true;
    panel.classList.add('analytics-prompt');
  }
})();
