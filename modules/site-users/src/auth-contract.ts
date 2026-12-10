export const SITE_AUTH_TEMPLATE = 'site-users/auth';
export const siteAuthStyles = ['tokens.css', 'zveno.css', 'fonts.css', 'auth.css']
  .map((file) => `/site-users-assets/${file}`);

export const EMAIL_MAX_LENGTH = 254;
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;
