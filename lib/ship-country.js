// The country a buyer last picked for shipping (product page "Ship to", checkout), kept in this browser so the
// checkout opens on the country they already chose. Client only.
import { isCountryCode } from '@/lib/countries';

const KEY = 'sellpify:shipCountry';

export function savedCountry(fallback = 'PK') {
  try {
    const code = localStorage.getItem(KEY);
    return isCountryCode(code) ? code : fallback;
  } catch {
    return fallback; // storage blocked
  }
}

export function saveCountry(code) {
  try {
    if (isCountryCode(code)) localStorage.setItem(KEY, code);
  } catch {
    // storage blocked: the choice just isn't remembered
  }
}
