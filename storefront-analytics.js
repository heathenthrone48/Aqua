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

  const settings = document.getElementById('analytics-preferences');
  window.addEventListener('storage', event => {
    if (event.key === preference && event.newValue !== 'yes') {
      window['ga-disable-' + id] = true;
    }
  });
  if (!settings && choice === 'yes') {
    startAnalytics();
    return;
  }
  if (!settings && choice === 'no') return;

  const panel = document.createElement('div');
  panel.className = 'analytics-choice';
  const message = document.createElement('p');
  message.textContent = 'With your permission, we use analytics cookies to understand how people use NeerBeku and improve the website.';

  const buttons = document.createElement('div');
  for (const [value, title] of [['no', 'Decline'], ['yes', 'Allow analytics']]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = title;
    button.addEventListener('click', () => {
      try { localStorage.setItem(preference, value); } catch {}
      if (settings) {
        const status = settings.querySelector('[role="status"]');
        status.textContent = value === 'yes' ? 'Analytics allowed.' : 'Analytics turned off.';
      } else {
        panel.remove();
        if (value === 'yes') startAnalytics();
      }
    });
    buttons.append(button);
  }

  panel.append(message, buttons);
  if (settings) {
    settings.append(panel);
    const status = settings.querySelector('[role="status"]');
    status.textContent = choice === 'yes' ? 'Analytics allowed.' : 'Analytics off.';
  } else {
    panel.classList.add('analytics-prompt');
    const heading = document.createElement('h2');
    heading.id = 'analytics-prompt-title';
    heading.textContent = 'Your cookie choices';
    panel.prepend(heading);
    panel.setAttribute('aria-labelledby', heading.id);
    panel.setAttribute('role', 'region');
    document.body.append(panel);
  }
})();
