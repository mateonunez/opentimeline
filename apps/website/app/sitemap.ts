import type { MetadataRoute } from 'next'
import { site, url } from '@/content/site'

export const dynamic = 'force-static'

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    {
      // No lastmod: a build-time date would claim a change on every deploy, and search engines learn to ignore it.
      url: url('/'),
      videos: [
        {
          title: site.video.title,
          description: site.video.description,
          thumbnail_loc: url(site.video.poster),
          content_loc: url(site.video.src),
          duration: 18,
          publication_date: site.video.uploaded,
          family_friendly: 'yes',
        },
      ],
    },
  ]
}
