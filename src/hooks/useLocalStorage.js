import { useState, useEffect, useLayoutEffect } from 'react';

// Before the browser paints; on the server React only warns about layout effects
const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect;

// ==============================|| LOCAL STORAGE ||============================== //

export default function useLocalStorage(key, defaultValue) {
  // The server can't read what is stored here and renders the default: start with the same, then switch
  const [value, setValue] = useState(defaultValue);

  useBeforePaint(() => {
    const storedValue = localStorage.getItem(key);
    if (storedValue !== null) setValue(JSON.parse(storedValue));
  }, [key]);

  useEffect(() => {
    const listener = (e) => {
      if (typeof window !== 'undefined' && e.storageArea === localStorage && e.key === key) {
        setValue(e.newValue ? JSON.parse(e.newValue) : e.newValue);
      }
    };
    window.addEventListener('storage', listener);

    return () => {
      window.removeEventListener('storage', listener);
    };
  }, [key, defaultValue]);

  const setValueInLocalStorage = (newValue) => {
    setValue((currentValue) => {
      const result = typeof newValue === 'function' ? newValue(currentValue) : newValue;
      if (typeof window !== 'undefined') localStorage.setItem(key, JSON.stringify(result));
      return result;
    });
  };

  return [value, setValueInLocalStorage];
}
