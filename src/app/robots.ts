import type { MetadataRoute } from 'next';
import { getConfig } from '@/lib/config';
import { robotsPolicy } from '@/lib/seo';

export const dynamic = 'force-dynamic';

export default function robots(): MetadataRoute.Robots {
  return robotsPolicy(getConfig());
}
