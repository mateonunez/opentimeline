import type { MetadataRoute } from 'next'
import { site, url } from '@/content/site'

export const dynamic = 'force-static'

export default function robots(): MetadataRoute.Robots {
  // Crawlers may read every page; a preview says noindex in its own metadata instead of hiding behind Disallow.
  return {
    rules: { userAgent: '*', allow: '/' },
    ...(site.indexable ? { sitemap: url('/sitemap.xml'), host: site.origin } : {}),
  }
}
