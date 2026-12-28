import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { GET } from '../meldekort';
import type { APIContext } from 'astro';

// Mock all API clients
vi.mock('../../../lib/api/clients/dagpenger', () => ({
  hentMeldekortDataFraDP: vi.fn(),
}));

vi.mock('../../../lib/api/clients/arbeidsavklaringspenger', () => ({
  hentMeldekortDataFraAAP: vi.fn(),
}));

vi.mock('../../../lib/api/clients/tiltakspenger', () => ({
  hentMeldekortDataFraTP: vi.fn(),
}));

vi.mock('../../../lib/api/clients/arena', () => ({
  hentMeldekortDataFraArena: vi.fn(),
  hentHarDPFraArena: vi.fn(),
  hentHarIkkeDPMeldekortFraArena: vi.fn(),
}));

// Mock logger
vi.mock('../../../lib/utils/logger', () => ({
  logger: {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
  },
}));

// Mock @navikt/oasis
vi.mock('@navikt/oasis', () => ({
  getToken: vi.fn(),
}));

describe('meldekort API endpoint', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    vi.stubEnv('ENFORCE_LOGIN', 'true');

    // Arena kalles alltid - standard er at brukeren ikke finnes i Arena
    const { hentMeldekortDataFraArena, hentHarDPFraArena, hentHarIkkeDPMeldekortFraArena } =
      await import('../../../lib/api/clients/arena');
    vi.mocked(hentMeldekortDataFraArena).mockResolvedValue({ success: true });
    vi.mocked(hentHarDPFraArena).mockResolvedValue({ success: true, data: false });
    vi.mocked(hentHarIkkeDPMeldekortFraArena).mockResolvedValue({ success: true, data: false });
  });

  const tpMedAktivtMeldekort = {
    harInnsendteMeldekort: false,
    meldekortTilUtfylling: [
      { kanSendesFra: '2026-03-10', kanFyllesUtFra: null, fristForInnsending: '2026-03-24' },
    ],
    redirectUrl: 'https://www.nav.no/tiltakspenger/meldekort',
  };

  const arenaMedAktivtMeldekort = {
    harInnsendteMeldekort: true,
    meldekortTilUtfylling: [
      {
        fraOgMed: '2026-03-02',
        tilOgMed: '2026-03-15',
        uke: '10-11',
        kanSendesFra: '2026-03-14',
        kanFyllesUtFra: '2026-03-14',
        fristForInnsending: '2026-03-23',
        etterregistrering: false,
      },
    ],
    redirectUrl: 'https://www.nav.no/felles-meldekort',
  };

  const mockContext = () =>
    ({
      request: { headers: new Headers() },
      url: new URL('http://localhost:4321/api/meldekort'),
    }) as unknown as APIContext;

  describe('arena når bruker har DP (/hardp)', () => {
    const oppsett = async (harDP: { success: boolean; data?: boolean; error?: string }) => {
      const { hentMeldekortDataFraDP } = await import('../../../lib/api/clients/dagpenger');
      const { hentMeldekortDataFraAAP } = await import(
        '../../../lib/api/clients/arbeidsavklaringspenger'
      );
      const { hentMeldekortDataFraTP } = await import('../../../lib/api/clients/tiltakspenger');
      const { hentMeldekortDataFraArena, hentHarDPFraArena } = await import(
        '../../../lib/api/clients/arena'
      );
      const { getToken } = await import('@navikt/oasis');

      vi.mocked(getToken).mockReturnValue('test-token');
      vi.mocked(hentMeldekortDataFraDP).mockResolvedValue({ success: true });
      vi.mocked(hentMeldekortDataFraAAP).mockResolvedValue({ success: true });
      vi.mocked(hentMeldekortDataFraTP).mockResolvedValue({
        success: true,
        data: tpMedAktivtMeldekort,
      });
      vi.mocked(hentMeldekortDataFraArena).mockResolvedValue({
        success: true,
        data: arenaMedAktivtMeldekort,
      });
      vi.mocked(hentHarDPFraArena).mockResolvedValue(harDP);
      return { hentHarDPFraArena };
    };

    it('skal vise arena-meldekort som dagpenger når /hardp svarer 307', async () => {
      await oppsett({ success: true, data: true });

      const response = await GET(mockContext());

      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.arena).toBeUndefined();
      expect(body.dagpenger).toEqual({
        harInnsendteMeldekort: true,
        meldekortTilUtfylling: [
          {
            kanSendesFra: '2026-03-14',
            kanFyllesUtFra: '2026-03-14',
            fristForInnsending: '2026-03-23',
          },
        ],
        redirectUrl: 'https://www.nav.no/felles-meldekort',
      });
      expect(body.tiltakspenger).toEqual(tpMedAktivtMeldekort);
    });

    it('skal bruke redirectUrl fra dp-meldekort når dagpenger ikke har aktive meldekort', async () => {
      await oppsett({ success: true, data: true });
      const { hentMeldekortDataFraDP } = await import('../../../lib/api/clients/dagpenger');
      vi.mocked(hentMeldekortDataFraDP).mockResolvedValue({
        success: true,
        data: {
          harInnsendteMeldekort: false,
          meldekortTilUtfylling: [],
          redirectUrl: 'https://www.nav.no/dagpenger/meldekort',
        },
      });

      const response = await GET(mockContext());
      const body = await response.json();

      expect(body.arena).toBeUndefined();
      expect(body.dagpenger).toEqual({
        harInnsendteMeldekort: true,
        meldekortTilUtfylling: [
          {
            kanSendesFra: '2026-03-14',
            kanFyllesUtFra: '2026-03-14',
            fristForInnsending: '2026-03-23',
          },
        ],
        redirectUrl: 'https://www.nav.no/dagpenger/meldekort',
      });
    });

    it('skal ikke ta med dagpenger uten aktive meldekort i resultatet', async () => {
      await oppsett({ success: true, data: false });
      const { hentMeldekortDataFraDP } = await import('../../../lib/api/clients/dagpenger');
      vi.mocked(hentMeldekortDataFraDP).mockResolvedValue({
        success: true,
        data: {
          harInnsendteMeldekort: false,
          meldekortTilUtfylling: [],
          redirectUrl: 'https://www.nav.no/dagpenger/meldekort',
        },
      });

      const response = await GET(mockContext());
      const body = await response.json();

      expect(body.dagpenger).toBeUndefined();
      expect(body.arena).toBeDefined();
    });

    it('skal vise arena som felles meldekort når /hardp svarer 200', async () => {
      await oppsett({ success: true, data: false });

      const response = await GET(mockContext());
      const body = await response.json();

      expect(body.arena).toBeDefined();
      expect(body.dagpenger).toBeUndefined();
    });

    it('skal returnere 503 når /hardp feiler', async () => {
      await oppsett({ success: false, error: 'Arena hardp returned 500' });

      const response = await GET(mockContext());

      expect(response.status).toBe(503);
    });

    it('skal ikke kalle /hardp når arena ikke har aktive meldekort', async () => {
      const { hentHarDPFraArena } = await oppsett({ success: true, data: true });
      const { hentMeldekortDataFraArena } = await import('../../../lib/api/clients/arena');
      vi.mocked(hentMeldekortDataFraArena).mockResolvedValue({
        success: true,
        data: {
          harInnsendteMeldekort: false,
          meldekortTilUtfylling: [],
          redirectUrl: 'https://www.nav.no/felles-meldekort',
        },
      });

      await GET(mockContext());

      expect(hentHarDPFraArena).not.toHaveBeenCalled();
    });

    it('skal beholde arena når DP-bruker har Arena-meldekort utenom ARBS/DAGP', async () => {
      const { hentHarDPFraArena } = await oppsett({ success: true, data: true });
      const { hentHarIkkeDPMeldekortFraArena } = await import('../../../lib/api/clients/arena');
      vi.mocked(hentHarIkkeDPMeldekortFraArena).mockResolvedValue({ success: true, data: true });
      const { hentMeldekortDataFraDP } = await import('../../../lib/api/clients/dagpenger');
      vi.mocked(hentMeldekortDataFraDP).mockResolvedValue({
        success: true,
        data: {
          harInnsendteMeldekort: false,
          meldekortTilUtfylling: [],
          redirectUrl: 'https://www.nav.no/dagpenger/meldekort',
        },
      });

      const response = await GET(mockContext());
      const body = await response.json();

      expect(hentHarDPFraArena).toHaveBeenCalled();
      expect(body.arena).toEqual({
        harInnsendteMeldekort: true,
        meldekortTilUtfylling: [
          {
            kanSendesFra: '2026-03-14',
            kanFyllesUtFra: '2026-03-14',
            fristForInnsending: '2026-03-23',
          },
        ],
        redirectUrl: 'https://www.nav.no/felles-meldekort',
      });
      expect(body.dagpenger).toBeUndefined();
      expect(body.tiltakspenger).toEqual(tpMedAktivtMeldekort);
    });

    it('skal returnere 503 når /person/meldekort feiler', async () => {
      const { hentHarDPFraArena } = await oppsett({ success: true, data: true });
      const { hentHarIkkeDPMeldekortFraArena } = await import('../../../lib/api/clients/arena');
      vi.mocked(hentHarIkkeDPMeldekortFraArena).mockResolvedValue({
        success: false,
        error: 'Arena person/meldekort returned 500',
      });

      const response = await GET(mockContext());

      expect(response.status).toBe(503);
      expect(hentHarDPFraArena).toHaveBeenCalled();
    });

    it('skal ikke kalle /person/meldekort når /hardp svarer 200', async () => {
      await oppsett({ success: true, data: false });
      const { hentHarIkkeDPMeldekortFraArena } = await import('../../../lib/api/clients/arena');

      const response = await GET(mockContext());
      const body = await response.json();

      expect(hentHarIkkeDPMeldekortFraArena).not.toHaveBeenCalled();
      expect(body.arena).toBeDefined();
    });

    it('skal ikke kalle /person/meldekort når /hardp feiler', async () => {
      await oppsett({ success: false, error: 'Arena hardp returned 500' });
      const { hentHarIkkeDPMeldekortFraArena } = await import('../../../lib/api/clients/arena');

      const response = await GET(mockContext());

      expect(response.status).toBe(503);
      expect(hentHarIkkeDPMeldekortFraArena).not.toHaveBeenCalled();
    });
  });

  describe('arena sammen med andre ytelser', () => {
    it('skal hente arena selv om en annen ytelse har aktive meldekort', async () => {
      const { hentMeldekortDataFraDP } = await import('../../../lib/api/clients/dagpenger');
      const { hentMeldekortDataFraAAP } = await import(
        '../../../lib/api/clients/arbeidsavklaringspenger'
      );
      const { hentMeldekortDataFraTP } = await import('../../../lib/api/clients/tiltakspenger');
      const { hentMeldekortDataFraArena } = await import('../../../lib/api/clients/arena');
      const { getToken } = await import('@navikt/oasis');

      vi.mocked(getToken).mockReturnValue('test-token');
      vi.mocked(hentMeldekortDataFraDP).mockResolvedValue({ success: true });
      vi.mocked(hentMeldekortDataFraAAP).mockResolvedValue({ success: true });
      vi.mocked(hentMeldekortDataFraTP).mockResolvedValue({
        success: true,
        data: tpMedAktivtMeldekort,
      });
      vi.mocked(hentMeldekortDataFraArena).mockResolvedValue({
        success: true,
        data: arenaMedAktivtMeldekort,
      });

      const response = await GET(mockContext());

      expect(hentMeldekortDataFraArena).toHaveBeenCalledWith('test-token');
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.tiltakspenger).toEqual(tpMedAktivtMeldekort);
      expect(body.arena).toEqual({
        harInnsendteMeldekort: true,
        meldekortTilUtfylling: [
          {
            kanSendesFra: '2026-03-14',
            kanFyllesUtFra: '2026-03-14',
            fristForInnsending: '2026-03-23',
          },
        ],
        redirectUrl: 'https://www.nav.no/felles-meldekort',
      });
    });

    it('skal redirecte til ytelsen når arena ikke har aktive meldekort', async () => {
      const { hentMeldekortDataFraDP } = await import('../../../lib/api/clients/dagpenger');
      const { hentMeldekortDataFraAAP } = await import(
        '../../../lib/api/clients/arbeidsavklaringspenger'
      );
      const { hentMeldekortDataFraTP } = await import('../../../lib/api/clients/tiltakspenger');
      const { hentMeldekortDataFraArena } = await import('../../../lib/api/clients/arena');
      const { getToken } = await import('@navikt/oasis');

      vi.mocked(getToken).mockReturnValue('test-token');
      vi.mocked(hentMeldekortDataFraDP).mockResolvedValue({ success: true });
      vi.mocked(hentMeldekortDataFraAAP).mockResolvedValue({ success: true });
      vi.mocked(hentMeldekortDataFraTP).mockResolvedValue({
        success: true,
        data: tpMedAktivtMeldekort,
      });
      vi.mocked(hentMeldekortDataFraArena).mockResolvedValue({
        success: true,
        data: {
          harInnsendteMeldekort: false,
          meldekortTilUtfylling: [],
          redirectUrl: 'https://www.nav.no/felles-meldekort',
        },
      });

      const response = await GET(mockContext());

      expect(response.status).toBe(307);
      expect(response.headers.get('Location')).toBe('https://www.nav.no/tiltakspenger/meldekort');
    });

    it('skal returnere 503 når arena feiler selv om en annen ytelse har aktive meldekort', async () => {
      const { hentMeldekortDataFraDP } = await import('../../../lib/api/clients/dagpenger');
      const { hentMeldekortDataFraAAP } = await import(
        '../../../lib/api/clients/arbeidsavklaringspenger'
      );
      const { hentMeldekortDataFraTP } = await import('../../../lib/api/clients/tiltakspenger');
      const { hentMeldekortDataFraArena } = await import('../../../lib/api/clients/arena');
      const { getToken } = await import('@navikt/oasis');

      vi.mocked(getToken).mockReturnValue('test-token');
      vi.mocked(hentMeldekortDataFraDP).mockResolvedValue({ success: true });
      vi.mocked(hentMeldekortDataFraAAP).mockResolvedValue({ success: true });
      vi.mocked(hentMeldekortDataFraTP).mockResolvedValue({
        success: true,
        data: tpMedAktivtMeldekort,
      });
      vi.mocked(hentMeldekortDataFraArena).mockResolvedValue({
        success: false,
        error: 'Arena API returned 500',
      });

      const response = await GET(mockContext());

      expect(response.status).toBe(503);
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe('logging when API calls fail', () => {
    it('skal logge error når ett API-kall feiler', async () => {
      const { hentMeldekortDataFraDP } = await import('../../../lib/api/clients/dagpenger');
      const { hentMeldekortDataFraAAP } = await import(
        '../../../lib/api/clients/arbeidsavklaringspenger'
      );
      const { hentMeldekortDataFraTP } = await import('../../../lib/api/clients/tiltakspenger');
      const { getToken } = await import('@navikt/oasis');
      const { logger } = await import('../../../lib/utils/logger');

      vi.mocked(getToken).mockReturnValue('test-token');

      // DP feiler, resten OK
      vi.mocked(hentMeldekortDataFraDP).mockResolvedValue({
        success: false,
        error: 'DP API returned 500',
      });

      vi.mocked(hentMeldekortDataFraAAP).mockResolvedValue({
        success: true,
        data: undefined,
      });

      vi.mocked(hentMeldekortDataFraTP).mockResolvedValue({
        success: true,
        data: undefined,
      });

      const mockContext = {
        request: {
          headers: new Headers(),
        },
        url: new URL('http://localhost:4321/api/meldekort'),
      } as unknown as APIContext;

      const response = await GET(mockContext);

      expect(response.status).toBe(503);
      expect(logger.error).toHaveBeenCalledWith(
        'Ett eller flere API-kall til meldekort-tjenester feilet',
        {
          failedServices: ['dagpenger'],
          errors: {
            dagpenger: 'DP API returned 500',
            aap: null,
            tiltakspenger: null,
          },
        },
      );
    });

    it('skal logge error når flere API-kall feiler', async () => {
      const { hentMeldekortDataFraDP } = await import('../../../lib/api/clients/dagpenger');
      const { hentMeldekortDataFraAAP } = await import(
        '../../../lib/api/clients/arbeidsavklaringspenger'
      );
      const { hentMeldekortDataFraTP } = await import('../../../lib/api/clients/tiltakspenger');
      const { getToken } = await import('@navikt/oasis');
      const { logger } = await import('../../../lib/utils/logger');

      vi.mocked(getToken).mockReturnValue('test-token');

      // DP og AAP feiler
      vi.mocked(hentMeldekortDataFraDP).mockResolvedValue({
        success: false,
        error: 'DP API returned 500',
      });

      vi.mocked(hentMeldekortDataFraAAP).mockResolvedValue({
        success: false,
        error: 'AAP token exchange failed',
      });

      vi.mocked(hentMeldekortDataFraTP).mockResolvedValue({
        success: true,
        data: undefined,
      });

      const mockContext = {
        request: {
          headers: new Headers(),
        },
        url: new URL('http://localhost:4321/api/meldekort'),
      } as unknown as APIContext;

      const response = await GET(mockContext);

      expect(response.status).toBe(503);
      expect(logger.error).toHaveBeenCalledWith(
        'Ett eller flere API-kall til meldekort-tjenester feilet',
        {
          failedServices: ['dagpenger', 'aap'],
          errors: {
            dagpenger: 'DP API returned 500',
            aap: 'AAP token exchange failed',
            tiltakspenger: null,
          },
        },
      );
    });

    it('skal returnere 503 når arena-kall feiler', async () => {
      const { hentMeldekortDataFraDP } = await import('../../../lib/api/clients/dagpenger');
      const { hentMeldekortDataFraAAP } = await import(
        '../../../lib/api/clients/arbeidsavklaringspenger'
      );
      const { hentMeldekortDataFraTP } = await import('../../../lib/api/clients/tiltakspenger');
      const { hentMeldekortDataFraArena } = await import('../../../lib/api/clients/arena');
      const { getToken } = await import('@navikt/oasis');
      const { logger } = await import('../../../lib/utils/logger');

      vi.mocked(getToken).mockReturnValue('test-token');

      // Alle ytelser OK, men ingen har aktive meldekort
      vi.mocked(hentMeldekortDataFraDP).mockResolvedValue({
        success: true,
        data: undefined,
      });

      vi.mocked(hentMeldekortDataFraAAP).mockResolvedValue({
        success: true,
        data: undefined,
      });

      vi.mocked(hentMeldekortDataFraTP).mockResolvedValue({
        success: true,
        data: undefined,
      });

      // Arena feiler
      vi.mocked(hentMeldekortDataFraArena).mockResolvedValue({
        success: false,
        error: 'Arena API returned 503',
      });

      const mockContext = {
        request: {
          headers: new Headers(),
        },
        url: new URL('http://localhost:4321/api/meldekort'),
      } as unknown as APIContext;

      const response = await GET(mockContext);

      expect(response.status).toBe(503);
      expect(logger.error).toHaveBeenCalledWith('Arena-kall (meldekort-api) feilet', {
        service: 'arena/meldekort-api',
        error: 'Arena API returned 503',
      });
    });

    it('skal logge info når arena returnerer tom redirectUrl', async () => {
      const { hentMeldekortDataFraDP } = await import('../../../lib/api/clients/dagpenger');
      const { hentMeldekortDataFraAAP } = await import(
        '../../../lib/api/clients/arbeidsavklaringspenger'
      );
      const { hentMeldekortDataFraTP } = await import('../../../lib/api/clients/tiltakspenger');
      const { hentMeldekortDataFraArena } = await import('../../../lib/api/clients/arena');
      const { getToken } = await import('@navikt/oasis');
      const { logger } = await import('../../../lib/utils/logger');

      vi.mocked(getToken).mockReturnValue('test-token');

      // Alle ytelser OK, men ingen har aktive meldekort
      vi.mocked(hentMeldekortDataFraDP).mockResolvedValue({
        success: true,
        data: undefined,
      });

      vi.mocked(hentMeldekortDataFraAAP).mockResolvedValue({
        success: true,
        data: undefined,
      });

      vi.mocked(hentMeldekortDataFraTP).mockResolvedValue({
        success: true,
        data: undefined,
      });

      // Arena returnerer tom redirectUrl
      vi.mocked(hentMeldekortDataFraArena).mockResolvedValue({
        success: true,
        data: {
          harInnsendteMeldekort: false,
          meldekortTilUtfylling: [],
          redirectUrl: '',
        },
      });

      const mockContext = {
        request: {
          headers: new Headers(),
        },
        url: new URL('http://localhost:4321/api/meldekort'),
      } as unknown as APIContext;

      const response = await GET(mockContext);

      expect(response.status).toBe(200);
      expect(logger.info).toHaveBeenCalledWith(
        'Arena returnerte tom redirectUrl - ingen redirect tilgjengelig',
      );
    });

    it('skal logge warn når arena returnerer ugyldig redirectUrl', async () => {
      const { hentMeldekortDataFraDP } = await import('../../../lib/api/clients/dagpenger');
      const { hentMeldekortDataFraAAP } = await import(
        '../../../lib/api/clients/arbeidsavklaringspenger'
      );
      const { hentMeldekortDataFraTP } = await import('../../../lib/api/clients/tiltakspenger');
      const { hentMeldekortDataFraArena } = await import('../../../lib/api/clients/arena');
      const { getToken } = await import('@navikt/oasis');
      const { logger } = await import('../../../lib/utils/logger');

      vi.mocked(getToken).mockReturnValue('test-token');

      // Alle ytelser OK, men ingen har aktive meldekort
      vi.mocked(hentMeldekortDataFraDP).mockResolvedValue({
        success: true,
        data: undefined,
      });

      vi.mocked(hentMeldekortDataFraAAP).mockResolvedValue({
        success: true,
        data: undefined,
      });

      vi.mocked(hentMeldekortDataFraTP).mockResolvedValue({
        success: true,
        data: undefined,
      });

      // Arena returnerer ugyldig redirectUrl (ikke relativ path)
      vi.mocked(hentMeldekortDataFraArena).mockResolvedValue({
        success: true,
        data: {
          harInnsendteMeldekort: false,
          meldekortTilUtfylling: [],
          redirectUrl: 'https://example.com/redirect',
        },
      });

      const mockContext = {
        request: {
          headers: new Headers(),
        },
        url: new URL('http://localhost:4321/api/meldekort'),
      } as unknown as APIContext;

      const response = await GET(mockContext);

      expect(response.status).toBe(503);
      const body = await response.json();
      expect(body).toEqual({
        error: 'Arena returnerte ugyldig redirectUrl',
        details: {
          arena: 'Ugyldig URL https://example.com/redirect',
        },
      });
      expect(logger.warn).toHaveBeenCalledWith(
        'Ugyldig redirectUrl fra arena - må være sikker intern NAV URL',
        {
          redirectUrl: 'https://example.com/redirect',
        },
      );
    });

    it('skal akseptere intern NAV URL fra arena', async () => {
      const { hentMeldekortDataFraDP } = await import('../../../lib/api/clients/dagpenger');
      const { hentMeldekortDataFraAAP } = await import(
        '../../../lib/api/clients/arbeidsavklaringspenger'
      );
      const { hentMeldekortDataFraTP } = await import('../../../lib/api/clients/tiltakspenger');
      const { hentMeldekortDataFraArena } = await import('../../../lib/api/clients/arena');
      const { getToken } = await import('@navikt/oasis');
      const { logger } = await import('../../../lib/utils/logger');

      vi.mocked(getToken).mockReturnValue('test-token');

      // Alle ytelser OK, men ingen har aktive meldekort
      vi.mocked(hentMeldekortDataFraDP).mockResolvedValue({
        success: true,
        data: undefined,
      });

      vi.mocked(hentMeldekortDataFraAAP).mockResolvedValue({
        success: true,
        data: undefined,
      });

      vi.mocked(hentMeldekortDataFraTP).mockResolvedValue({
        success: true,
        data: undefined,
      });

      // Arena returnerer intern NAV URL
      vi.mocked(hentMeldekortDataFraArena).mockResolvedValue({
        success: true,
        data: {
          harInnsendteMeldekort: false,
          meldekortTilUtfylling: [],
          redirectUrl: 'https://meldekort-frontend-q2.intern.dev.nav.no/felles-meldekort',
        },
      });

      const mockContext = {
        request: {
          headers: new Headers(),
        },
        url: new URL('http://localhost:4321/api/meldekort'),
      } as unknown as APIContext;

      const response = await GET(mockContext);

      expect(response.status).toBe(307);
      expect(response.headers.get('Location')).toBe(
        'https://meldekort-frontend-q2.intern.dev.nav.no/felles-meldekort',
      );
      expect(logger.info).toHaveBeenCalledWith('Arena returnerte gyldig redirectUrl', {
        redirectUrl: 'https://meldekort-frontend-q2.intern.dev.nav.no/felles-meldekort',
        type: 'absolute',
      });
    });
  });
});
