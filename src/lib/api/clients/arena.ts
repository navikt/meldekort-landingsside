import { requestTokenxOboToken } from '@navikt/oasis';
import type { ArenaMeldekortResponse } from '../../types/meldekort';
import { logger } from '../../utils/logger';
import { shouldUseMockData, fetchWithTimeout, type ApiResult } from '../helpers';

/**
 * Mock data for arena når ingen ytelser har aktive meldekort.
 * Returnerer redirectUrl til felles-meldekort.
 */
const arenaMock: ArenaMeldekortResponse = {
  harInnsendteMeldekort: false,
  meldekortTilUtfylling: [],
  redirectUrl: '/felles-meldekort',
};

/**
 * Validerer at data matcher ArenaMeldekortResponse typen.
 */
function validerArenaData(data: unknown): data is ArenaMeldekortResponse {
  if (!data || typeof data !== 'object') {
    return false;
  }

  const obj = data as Record<string, unknown>;

  return (
    typeof obj.harInnsendteMeldekort === 'boolean' &&
    Array.isArray(obj.meldekortTilUtfylling) &&
    typeof obj.redirectUrl === 'string'
  );
}

type ArenaAuth = { ok: true; apiUrl: string; token: string } | { ok: false; error: string };

/**
 * Leser Arena-konfigurasjon og veksler inn TokenX-token for meldekort-api.
 */
async function hentArenaAuth(oboToken: string): Promise<ArenaAuth> {
  const apiUrl = import.meta.env.ARENA_API_URL ?? process.env.ARENA_API_URL;
  const audience = import.meta.env.ARENA_API_AUDIENCE ?? process.env.ARENA_API_AUDIENCE;

  if (!apiUrl || !audience) {
    const error = 'Missing Arena API configuration';
    logger.error(
      `${error}: hasArenaApiUrl=${Boolean(apiUrl)}, hasArenaApiAudience=${Boolean(audience)}`,
    );
    return { ok: false, error };
  }

  const tokenResult = await requestTokenxOboToken(oboToken, audience);

  if (!tokenResult.ok) {
    const error = `Arena token exchange failed: ${tokenResult.error.message}`;
    logger.error(error);
    return { ok: false, error };
  }

  return { ok: true, apiUrl, token: tokenResult.token };
}

/**
 * Henter meldekortdata fra arena (meldekort-api).
 * Kalles alltid, parallelt med dp/aap/tp.
 */
export async function hentMeldekortDataFraArena(
  oboToken: string,
): Promise<ApiResult<ArenaMeldekortResponse>> {
  if (shouldUseMockData()) {
    return { success: true, data: arenaMock };
  }

  try {
    const auth = await hentArenaAuth(oboToken);
    if (!auth.ok) {
      return { success: false, error: auth.error };
    }
    const { apiUrl, token } = auth;

    const response = await fetchWithTimeout(`${apiUrl}/api/person/meldekortstatus`, {
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
    });

    if (!response.ok) {
      // 404 betyr at bruker ikke finnes i Arena - behandle som "ingen data"
      if (response.status === 404) {
        logger.info('Arena API returned 404 - user not found, treating as no data');
        return { success: true };
      }
      const error = `Arena API returned ${response.status}`;
      logger.error(error);
      return { success: false, error };
    }

    const data: unknown = await response.json();

    if (!validerArenaData(data)) {
      const error = 'Arena API returned invalid data structure';
      logger.error(error);
      return { success: false, error };
    }

    logger.info('Arena API returned successfully', {
      hasRedirectUrl: !!data.redirectUrl && data.redirectUrl !== '',
      redirectUrl: data.redirectUrl || 'empty',
    });
    return { success: true, data };
  } catch (error) {
    const errorMsg = `Error fetching Arena data: ${error instanceof Error ? error.message : 'Unknown error'}`;
    logger.error(errorMsg);
    return { success: false, error: errorMsg };
  }
}

/**
 * Sjekker om brukeren egentlig er dagpengebruker, selv om meldekortene ligger i Arena.
 * meldekort-api /hardp svarer 307 TEMPORARY_REDIRECT hvis bruker skal til den nye
 * DP-løsningen, ellers 200.
 */
export async function hentHarDPFraArena(oboToken: string): Promise<ApiResult<boolean>> {
  if (shouldUseMockData()) {
    return { success: true, data: false };
  }

  try {
    const auth = await hentArenaAuth(oboToken);
    if (!auth.ok) {
      return { success: false, error: auth.error };
    }

    const response = await fetchWithTimeout(`${auth.apiUrl}/api/hardp`, {
      headers: {
        Authorization: `Bearer ${auth.token}`,
      },
      // meldekort-api returnerer 307 uten Location - redirect skal ikke følges
      redirect: 'manual',
    });

    if (response.status === 307) {
      logger.info('Arena hardp returned 307 - user has DP');
      return { success: true, data: true };
    }

    if (response.ok) {
      return { success: true, data: false };
    }

    const error = `Arena hardp returned ${response.status}`;
    logger.error(error);
    return { success: false, error };
  } catch (error) {
    const errorMsg = `Error fetching Arena hardp: ${error instanceof Error ? error.message : 'Unknown error'}`;
    logger.error(errorMsg);
    return { success: false, error: errorMsg };
  }
}
