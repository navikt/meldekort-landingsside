import { requestTokenxOboToken } from '@navikt/oasis';
import type { MeldekortData } from '../../types/meldekort';
import { dagpengerMock } from '../mockData';
import { logger } from '../../utils/logger';
import {
  shouldUseMockData,
  validerMeldekortData,
  fetchWithTimeout,
  type ApiResult,
} from '../helpers';

/** Henter meldekortdata for dagpenger. */
export async function hentMeldekortDataFraDP(oboToken: string): Promise<ApiResult<MeldekortData>> {
  if (shouldUseMockData()) {
    return { success: true, data: dagpengerMock };
  }

  const dpMeldekortApiUrl =
    import.meta.env.DP_MELDEKORT_API_URL ?? process.env.DP_MELDEKORT_API_URL;
  const dpMeldekortAudience =
    import.meta.env.DP_MELDEKORT_API_AUDIENCE ?? process.env.DP_MELDEKORT_API_AUDIENCE;

  if (!dpMeldekortApiUrl || !dpMeldekortAudience) {
    const error = 'Missing DP API configuration';
    logger.error(
      `${error}: dpMeldekortApiUrl=${Boolean(dpMeldekortApiUrl)}, dpMeldekortAudience=${Boolean(dpMeldekortAudience)}`,
    );
    return { success: false, error };
  }

  try {
    const tokenResult = await requestTokenxOboToken(oboToken, dpMeldekortAudience);

    if (!tokenResult.ok) {
      const error = `DP token exchange failed: ${tokenResult.error.message}`;
      logger.error(error);
      return { success: false, error };
    }

    const response = await fetchWithTimeout(`${dpMeldekortApiUrl}/meldekortstatus`, {
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${tokenResult.token}`,
      },
    });

    if (response.status === 204) {
      logger.info('DP API returned 204 - no data');
      return { success: true };
    }

    if (!response.ok) {
      const error = `DP API returned ${response.status}`;
      logger.error(error);
      return { success: false, error };
    }

    const data: unknown = await response.json();

    if (!validerMeldekortData(data)) {
      const error = 'DP API returned invalid data structure';
      logger.error(error, {
        receivedData: data,
        expectedFields: {
          harInnsendteMeldekort: 'boolean',
          meldekortTilUtfylling: 'array',
          redirectUrl: 'string',
        },
      });
      return { success: false, error };
    }

    // Returner data også når det ikke finnes aktive meldekort: redirectUrl trengs når
    // Arena-meldekort skal vises som dagpenger (meldekort-api /hardp = 307).
    if (!data.harInnsendteMeldekort && data.meldekortTilUtfylling.length === 0) {
      logger.info('DP API returned successfully - no active meldekort');
      return { success: true, data };
    }

    logger.info('DP API returned successfully with meldekort data', {
      harInnsendteMeldekort: data.harInnsendteMeldekort,
      antallTilUtfylling: data.meldekortTilUtfylling.length,
    });
    return { success: true, data };
  } catch (error) {
    const errorMsg = `Error fetching DP data: ${error instanceof Error ? error.message : 'Unknown error'}`;
    logger.error(errorMsg);
    return { success: false, error: errorMsg };
  }
}
