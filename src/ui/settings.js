// Réglages mémorisés d'une visite à l'autre (localStorage, clés « animusic.* »). Sans
// stockage (navigation privée, page intégrée) : valeur par défaut, rien n'est mémorisé.

const PREFIX = 'animusic.';

/** Valeur mémorisée (chaîne), ou `fallback`. */
export function load(key, fallback = null) {
  try {
    return localStorage.getItem(PREFIX + key) ?? fallback;
  } catch {
    return fallback;
  }
}

/** Mémorise une valeur (convertie en chaîne). */
export function save(key, value) {
  try {
    localStorage.setItem(PREFIX + key, String(value));
  } catch {
    /* réglage non mémorisé */
  }
}

/** Case à cocher mémorisée ('1' / '0') : état initial, puis chaque changement. */
export function persistCheckbox(input, key, { initial = false, onChange = () => {} } = {}) {
  input.checked = load(key, initial ? '1' : '0') === '1';
  input.addEventListener('change', () => {
    save(key, input.checked ? '1' : '0');
    onChange(input.checked);
  });
  return input.checked;
}
