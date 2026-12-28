import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  parseSiteSettings, readSiteValues, requireSiteLocale, siteKeys, siteValuesSchema, type ModuleContext,
} from '@zveno/module-kit';

const body = z.strictObject({ values: siteValuesSchema() });
type Localized = { Params: { locale: string } };

export function registerSiteSettingsRoutes(
  app: FastifyInstance,
  { auth, site, settings }: Pick<ModuleContext, 'auth' | 'site' | 'settings'>,
) {
  const opts = { onRequest: auth.requirePermission('site.manage') };
  async function get(locale: string) {
    requireSiteLocale(locale, site.locales);
    const values = readSiteValues(await settings.getMany(siteKeys, locale));
    return { locale, locales: site.locales, values };
  }

  app.get('/api/settings/site', opts, () => get(site.defaultLocale));
  app.get<Localized>('/api/settings/site/:locale', opts, request => get(request.params.locale));
  app.put<Localized>('/api/settings/site/:locale', opts, async request => {
    const { locale } = request.params;
    requireSiteLocale(locale, site.locales);
    const { values } = parseSiteSettings(body, request.body);
    await settings.setMany(values, locale);
    return { values };
  });
}
