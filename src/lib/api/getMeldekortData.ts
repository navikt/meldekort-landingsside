import { hentMeldekortDataFraDP } from './clients/dagpenger';
import { hentMeldekortDataFraAAP } from './clients/arbeidsavklaringspenger';
import { hentMeldekortDataFraTP } from './clients/tiltakspenger';
import {
  hentHarDPFraArena,
  hentHarIkkeDPMeldekortFraArena,
  hentMeldekortDataFraArena,
} from './clients/arena';
import {
  shouldUseMockData,
  harAktiveMeldekort,
  isValidRedirectUrl,
  flettArenaInnIDagpenger,
} from './helpers';
import { getScenario } from './scenarios';
import { logger } from '../utils/logger';
import type { AlleMeldekortData, ArenaMeldekortResponse, MeldekortData } from '../types/meldekort';

export interface MeldekortDataResult {
  success: true;
  data: AlleMeldekortData;
  redirectUrl?: string;
}

export interface MeldekortDataError {
  success: false;
  status: number;
  error: string;
  details?: Record<string, unknown>;
}

export type MeldekortDataResponse = MeldekortDataResult | MeldekortDataError;

/**
 * Henter meldekortdata fra alle ytelser (dagpenger, AAP, tiltakspenger, arena).
 * Kan brukes både fra API-endepunkt og direkte fra Astro-sider.
 */
export async function getMeldekortData(
  token: string | null,
  scenario?: string | null,
): Promise<MeldekortDataResponse> {
  const useMock = shouldUseMockData();

  // Hvis mock mode OG scenario er satt, bruk scenario data direkte
  if (useMock && scenario) {
    const scenarioData = getScenario(scenario);
    const { dagpenger, arena } = scenarioData.harDP
      ? {
          dagpenger: flettArenaInnIDagpenger(scenarioData.dagpenger, scenarioData.arena),
          arena: undefined,
        }
      : { dagpenger: scenarioData.dagpenger, arena: scenarioData.arena };
    return {
      success: true,
      data: {
        ...(dagpenger && { dagpenger }),
        ...(scenarioData.aap && { aap: scenarioData.aap }),
        ...(scenarioData.tiltakspenger && { tiltakspenger: scenarioData.tiltakspenger }),
        ...(arena && { arena }),
      },
      ...(scenarioData.redirectUrl && { redirectUrl: scenarioData.redirectUrl }),
    };
  }

  // Normal flow
  const actualToken = useMock ? 'mock-token' : token;

  if (!actualToken) {
    logger.error('No token provided to getMeldekortData', {
      useMock,
      enforceLogin: import.meta.env.ENFORCE_LOGIN ?? process.env.ENFORCE_LOGIN,
    });
    return {
      success: false,
      status: 401,
      error: 'Unauthorized',
    };
  }

  // Hent data fra alle ytelser parallelt. Arena hentes alltid, siden en bruker kan ha
  // meldekort i Arena samtidig som meldekort for f.eks. tiltakspenger.
  const [dpResult, aapResult, tpResult, arenaResult] = await Promise.all([
    hentMeldekortDataFraDP(actualToken),
    hentMeldekortDataFraAAP(actualToken),
    hentMeldekortDataFraTP(actualToken),
    hentMeldekortDataFraArena(actualToken),
  ]);

  // Sjekk om noen API-kall feilet
  const apiKallFeilet = !dpResult.success || !aapResult.success || !tpResult.success;

  if (apiKallFeilet) {
    // Logger detaljert informasjon om hvilke tjenester som feiler
    const failedServices = [];
    if (!dpResult.success) failedServices.push('dagpenger');
    if (!aapResult.success) failedServices.push('aap');
    if (!tpResult.success) failedServices.push('tiltakspenger');

    logger.error('Ett eller flere API-kall til meldekort-tjenester feilet', {
      failedServices,
      errors: {
        dagpenger: dpResult.success ? null : dpResult.error,
        aap: aapResult.success ? null : aapResult.error,
        tiltakspenger: tpResult.success ? null : tpResult.error,
      },
    });

    return {
      success: false,
      status: 503,
      error: 'Failed to fetch data from one or more services',
      details: {
        dagpenger: dpResult.success ? 'ok' : dpResult.error,
        aap: aapResult.success ? 'ok' : aapResult.error,
        tiltakspenger: tpResult.success ? 'ok' : tpResult.error,
      },
    };
  }

  // Hvis arena-kallet feiler, returner teknisk feil. Uten Arena-data kan vi ikke vite om
  // brukeren har Arena-meldekort, og vi risikerer å sende brukeren feil vei.
  if (!arenaResult.success) {
    logger.error('Arena-kall (meldekort-api) feilet', {
      service: 'arena/meldekort-api',
      error: arenaResult.error,
    });
    return {
      success: false,
      status: 503,
      error: 'Failed to fetch data from Arena',
      details: {
        arena: arenaResult.error,
      },
    };
  }

  // Valider redirectUrl fra arena før vi bruker den
  let arenaData: MeldekortData | undefined;
  if (arenaResult.data) {
    const arenaRedirectUrl = arenaResult.data.redirectUrl;

    // Arena returnerer tom string når det ikke er noen redirect
    if (arenaRedirectUrl === '') {
      logger.info('Arena returnerte tom redirectUrl - ingen redirect tilgjengelig');
    } else if (isValidRedirectUrl(arenaRedirectUrl)) {
      arenaData = tilMeldekortData(arenaResult.data);
      logger.info('Arena returnerte gyldig redirectUrl', {
        redirectUrl: arenaRedirectUrl,
        type: arenaRedirectUrl.startsWith('/') ? 'relative' : 'absolute',
      });
    } else {
      // Ugyldig redirectUrl fra arena - logg og fortsett uten arena
      logger.warn('Ugyldig redirectUrl fra arena - må være sikker intern NAV URL', {
        redirectUrl: arenaRedirectUrl,
      });
    }
  }

  // Arena-meldekort kan egentlig tilhøre en dagpengebruker.
  // meldekort-api /hardp svarer 307 hvis bruker er dagpengebruker (personregister).
  // Har en DP-bruker Arena-meldekort med andre meldegrupper enn ARBS/DAGP, må de sendes via felles-meldekort.
  // Ellers vises meldekortene som dagpenger-meldekort.
  let dagpengerData = dpResult.data;
  if (arenaData && harAktiveMeldekort(arenaData)) {
    const harDPResult = await hentHarDPFraArena(actualToken);
    if (!harDPResult.success) {
      return arenaFeil('/hardp', harDPResult.error);
    }

    if (harDPResult.data) {
      const ikkeDPResult = await hentHarIkkeDPMeldekortFraArena(actualToken);
      if (!ikkeDPResult.success) {
        return arenaFeil('/person/meldekort', ikkeDPResult.error);
      }

      if (ikkeDPResult.data) {
        logger.info(
          'Bruker har DP, men også Arena-meldekort utenom ARBS/DAGP - beholder felles meldekort',
        );
      } else {
        logger.info('Bruker har DP - viser Arena-meldekort som dagpenger-meldekort', {
          harDagpengerRedirectUrl: !!dpResult.data,
        });
        if (!dpResult.data) {
          logger.warn(
            'Bruker har DP, men dp-meldekort returnerte ingen redirectUrl - bruker Arena sin',
          );
        }
        dagpengerData = flettArenaInnIDagpenger(dpResult.data, arenaData);
        arenaData = undefined;
      }
    }
  }

  // dp-meldekort returnerer data også uten aktive meldekort (for å få redirectUrl),
  // men dagpenger skal bare være med i resultatet når det finnes aktive meldekort
  if (!harAktiveMeldekort(dagpengerData)) {
    dagpengerData = undefined;
  }

  // Sjekk om noen av de andre ytelsene har aktive meldekort
  const harAktiveYtelser =
    harAktiveMeldekort(dagpengerData) ||
    harAktiveMeldekort(aapResult.data) ||
    harAktiveMeldekort(tpResult.data);

  // Hvis ingen andre ytelser har aktive meldekort, send brukeren til arena (felles-meldekort)
  // dersom arena har en redirectUrl. Ellers vises arena som et eget kort på landingssiden
  // når brukeren har aktive Arena-meldekort.
  const redirectUrl = !harAktiveYtelser ? arenaData?.redirectUrl : undefined;

  const result: MeldekortDataResult = {
    success: true,
    data: {
      ...(dagpengerData && { dagpenger: dagpengerData }),
      ...(aapResult.data && { aap: aapResult.data }),
      ...(tpResult.data && { tiltakspenger: tpResult.data }),
      ...(arenaData && { arena: arenaData }),
    },
    ...(redirectUrl && { redirectUrl }),
  };

  logger.info('Successfully fetched meldekort data from all services', {
    hasDP: !!dagpengerData,
    hasAAP: !!aapResult.data,
    hasTP: !!tpResult.data,
    hasArena: !!arenaData,
    hasRedirectUrl: !!redirectUrl,
  });

  return result;
}

/**
 * Logger og lager 503-feil når et oppfølgingskall til meldekort-api feiler.
 */
function arenaFeil(endepunkt: string, error: string | undefined): MeldekortDataError {
  logger.error(`Arena-kall (meldekort-api ${endepunkt}) feilet`, {
    service: 'arena/meldekort-api',
    error,
  });
  return {
    success: false,
    status: 503,
    error: 'Failed to fetch data from Arena',
    details: {
      arena: error,
    },
  };
}

/**
 * Konverterer Arena-respons til felles MeldekortData-format.
 */
function tilMeldekortData(arena: ArenaMeldekortResponse): MeldekortData {
  return {
    harInnsendteMeldekort: arena.harInnsendteMeldekort,
    meldekortTilUtfylling: arena.meldekortTilUtfylling.map(
      ({ kanSendesFra, kanFyllesUtFra, fristForInnsending }) => ({
        kanSendesFra,
        kanFyllesUtFra,
        fristForInnsending,
      }),
    ),
    redirectUrl: arena.redirectUrl,
  };
}
