import { fileURLToPath } from 'node:url';

export const coreMigrations = [
  {
    id: 'core-0000-base',
    path: fileURLToPath(new URL('../migrations/0000_core.sql', import.meta.url)),
  },
  {
    id: 'core-0001-auth',
    path: fileURLToPath(new URL('../migrations/0001_auth.sql', import.meta.url)),
  },
  {
    id: 'core-0002-media',
    path: fileURLToPath(new URL('../migrations/0002_media.sql', import.meta.url)),
  },
  {
    id: 'core-0003-themes',
    path: fileURLToPath(new URL('../migrations/0003_themes.sql', import.meta.url)),
  },
  { id: 'core-0004-rate-limits', path: fileURLToPath(new URL('../migrations/0004_rate_limits.sql', import.meta.url)) },
  { id: 'core-0005-media-deletion', path: fileURLToPath(new URL('../migrations/0005_media_deletion.sql', import.meta.url)) },
  { id: 'core-0006-session-role', path: fileURLToPath(new URL('../migrations/0006_session_role.sql', import.meta.url)) },
  { id: 'core-0007-extension-registry', path: fileURLToPath(new URL('../migrations/0007_extension_registry.sql', import.meta.url)) },
  { id: 'core-0008-previous-release', path: fileURLToPath(new URL('../migrations/0008_previous_release.sql', import.meta.url)) },
  { id: 'core-0009-site-owner', path: fileURLToPath(new URL('../migrations/0009_site_owner.sql', import.meta.url)) },
  { id: 'core-0010-retained-media', path: fileURLToPath(new URL('../migrations/0010_retained_media.sql', import.meta.url)) },
  { id: 'core-0011-retained-data', path: fileURLToPath(new URL('../migrations/0011_retained_data.sql', import.meta.url)) },
  { id: 'core-0012-extension-adoption', path: fileURLToPath(new URL('../migrations/0012_extension_adoption.sql', import.meta.url)) },
  { id: 'core-0013-extension-task-owners', path: fileURLToPath(new URL('../migrations/0013_extension_task_owners.sql', import.meta.url)) },
  { id: 'core-0014-extension-updates', path: fileURLToPath(new URL('../migrations/0014_extension_updates.sql', import.meta.url)) },
  { id: 'core-0015-extension-requests', path: fileURLToPath(new URL('../migrations/0015_extension_requests.sql', import.meta.url)) },
];
