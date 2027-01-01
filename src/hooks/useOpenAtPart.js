import { useEffect } from 'react';

const STOPS = ['wheel', 'touchstart', 'pointerdown', 'keydown'];

/**
 * Opened at one of its parts ("/#pricing"): the browser looks for the part before it is there, and what is above it
 * comes later still. So the page goes there each time it grows, until somebody moves it, or for ten seconds.
 */
const useOpenAtPart = () => {
  useEffect(() => {
    const part = window.location.hash.slice(1);
    if (!part) return undefined;
    const growing = new ResizeObserver(() => document.getElementById(part)?.scrollIntoView());
    growing.observe(document.body);
    const stop = () => growing.disconnect();
    const timer = setTimeout(stop, 10000);
    STOPS.forEach((name) => window.addEventListener(name, stop, { passive: true }));
    return () => {
      stop();
      clearTimeout(timer);
      STOPS.forEach((name) => window.removeEventListener(name, stop));
    };
  }, []);
};

export default useOpenAtPart;
