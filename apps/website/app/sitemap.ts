import type { MetadataRoute } from 'next'
import { site, url } from '@/content/site'

export const dynamic = 'force-static'

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    {
      url: url('/'),
      // The site changes when it is rebuilt, so the build time is its real modification date.
      lastModified: new Date(),
      changeFrequency: 'weekly',
      priority: 1,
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
    { url: url('/llms.txt'), lastModified: new Date(), changeFrequency: 'weekly', priority: 0.3 },
  ]
}
