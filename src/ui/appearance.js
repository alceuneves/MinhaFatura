const appearance = (() => {
  const key = 'minhafatura.theme';
  const meta = document.querySelector('meta[name="color-scheme"]');
  const system = window.matchMedia('(prefers-color-scheme: dark)');

  const pin = value => value === 'light' || value === 'dark' ? value : null;
  let selected;
  try { selected = pin(localStorage.getItem(key)); } catch { selected = null; }

  const systemLabel = () => `Seguir o sistema (${system.matches ? 'escuro' : 'claro'})`;
  const logo = () => (selected || (system.matches ? 'dark' : 'light')) === 'light'
    ? 'assets/minhafatura-claro.png' : 'assets/minhafatura.png';

  function update() {
    meta.content = selected || 'light dark';
    for (const image of document.querySelectorAll('[data-theme-logo]')) {
      if (image.getAttribute('src') !== logo()) image.src = logo();
    }
    for (const picker of document.querySelectorAll('[data-theme-picker]')) {
      picker.value = selected || 'system';
      picker.options[0].textContent = systemLabel();
    }
  }

  document.addEventListener('change', event => {
    if (!event.target.matches('[data-theme-picker]')) return;
    selected = pin(event.target.value);
    update();
    try {
      if (selected) localStorage.setItem(key, selected);
      else localStorage.removeItem(key);
    } catch {
      // O tema permanece ativo mesmo se o armazenamento estiver indisponível.
    }
  });
  system.addEventListener('change', update);
  window.addEventListener('storage', event => {
    if (event.key !== key && event.key !== null) return;
    selected = pin(event.newValue);
    update();
  });
  update();

  return {
    logo,
    picker: () => `<label class="theme-picker"><span>Tema</span><select data-theme-picker>
      <option value="system" ${selected ? '' : 'selected'}>${systemLabel()}</option>
      <option value="light" ${selected === 'light' ? 'selected' : ''}>Claro</option>
      <option value="dark" ${selected === 'dark' ? 'selected' : ''}>Escuro</option>
    </select></label>`,
  };
})();
