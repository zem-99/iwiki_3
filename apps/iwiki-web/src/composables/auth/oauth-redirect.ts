const REDIRECT_KEY = 'iwiki-oauth-redirect';

export function saveOAuthRedirect(path: string) {
  sessionStorage.setItem(REDIRECT_KEY, path);
}

export function consumeOAuthRedirect(fallback = '/spaces') {
  const redirect = sessionStorage.getItem(REDIRECT_KEY) || fallback;
  sessionStorage.removeItem(REDIRECT_KEY);
  return redirect;
}
