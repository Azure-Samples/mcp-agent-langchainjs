import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { type HttpRequest, type InvocationContext } from '@azure/functions';
import { DefaultAzureCredential, getBearerTokenProvider } from '@azure/identity';

const azureOpenAiScope = 'https://cognitiveservices.azure.com/.default';

let credentials: DefaultAzureCredential | undefined;

export function getCredentials(): DefaultAzureCredential {
  // Use the current user identity to authenticate.
  // No secrets needed, it uses `az login` or `azd auth login` locally,
  // and managed identity when deployed on Azure.
  credentials ||= new DefaultAzureCredential();
  return credentials;
}

export function getAzureOpenAiTokenProvider() {
  return getBearerTokenProvider(getCredentials(), azureOpenAiScope);
}

export function getInternalUserId(request: HttpRequest, context: InvocationContext): string | undefined {
  const header = request.headers.get('x-ms-client-principal');
  if (!header) {
    return undefined;
  }

  let principal: unknown;
  try {
    principal = JSON.parse(Buffer.from(header, 'base64').toString('utf8'));
  } catch {
    context.warn('Invalid Static Web Apps client principal.');
    return undefined;
  }

  if (
    !principal ||
    typeof principal !== 'object' ||
    !('userId' in principal) ||
    typeof principal.userId !== 'string' ||
    !principal.userId ||
    !('userRoles' in principal) ||
    !Array.isArray(principal.userRoles) ||
    !principal.userRoles.includes('authenticated')
  ) {
    return undefined;
  }

  // The linked SWA ingress authenticates the principal; the hash only preserves existing storage IDs.
  return createHash('sha256').update(principal.userId).digest('hex').slice(0, 32);
}
