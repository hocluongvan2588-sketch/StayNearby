import { okJson } from '@/lib/http';
import { isOAuthConfigured } from '@/lib/auth/oauth';

export async function GET() {
  return okJson({ google: isOAuthConfigured('google'), apple: isOAuthConfigured('apple') });
}
