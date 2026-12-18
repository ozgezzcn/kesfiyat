import { useIsFocused } from 'expo-router';

/**
 * Whether the screen that renders this hook is the focused route. Outside the route tree (component tests render
 * screens directly) there is no focus context; the screen is then treated as focused.
 */
export function useScreenFocused(): boolean {
  // useIsFocused always reads the same context first, so hook order is identical on every render;
  // only its "no context" error (or a test mock without it) is turned into the default.
  try {
    return useIsFocused();
  } catch {
    return true;
  }
}
