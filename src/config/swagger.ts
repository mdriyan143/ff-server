export const swaggerDocument = {
  openapi: '3.0.3',
  info: {
    title: 'E SPORTS Hub API',
    version: '1.0.0',
    description:
      'Production-ready Free Fire Tournament Platform API for Bangladesh. Supports Solo/Duo/Squad/Clash Squad/Lone Wolf, multi-round championships, atomic slot booking, immutable wallet ledger, secure room credentials, and idempotent prize payouts.',
  },
  servers: [
    {
      url: '/api/v1',
      description: 'Version 1 API',
    },
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
    },
  },
  security: [{ bearerAuth: [] }],
  paths: {
    '/health': {
      get: {
        summary: 'Health check',
        tags: ['System'],
        responses: { '200': { description: 'API is healthy' } },
      },
    },
    '/auth/register': {
      post: {
        summary: 'Register a new player account',
        tags: ['Auth'],
        responses: { '201': { description: 'Account created with JWT tokens' } },
      },
    },
    '/auth/login': {
      post: {
        summary: 'Login with email or username',
        tags: ['Auth'],
        responses: { '200': { description: 'Authenticated' } },
      },
    },
    '/tournaments': {
      get: {
        summary: 'List tournaments with filters',
        tags: ['Tournaments'],
        responses: { '200': { description: 'List of tournaments with slot summaries' } },
      },
      post: {
        summary: 'Create a tournament (Admin)',
        tags: ['Tournaments'],
        responses: { '201': { description: 'Tournament, stages, matches, lobbies & slots created' } },
      },
    },
    '/registrations': {
      post: {
        summary: 'Register for a match (atomic slot claim)',
        tags: ['Registrations'],
        responses: { '201': { description: 'Registration confirmed, reserved, or waitlisted' } },
      },
    },
    '/slots/match/{matchId}': {
      get: {
        summary: 'Get authoritative slot grid and summary for a match',
        tags: ['Slots'],
        responses: { '200': { description: 'Slot summary, lobbies, and slots' } },
      },
    },
    '/room-details/{matchId}': {
      get: {
        summary: 'Get room ID and password (confirmed participants after release time only)',
        tags: ['Room Details'],
        responses: { '200': { description: 'Room credentials' }, '403': { description: 'Not eligible or not released yet' } },
      },
    },
    '/results/match/{matchId}/publish': {
      post: {
        summary: 'Publish match results and distribute prizes idempotently',
        tags: ['Results'],
        responses: { '200': { description: 'Results published and prizes credited' } },
      },
    },
    '/wallet': {
      get: {
        summary: 'Get player wallet balances',
        tags: ['Wallet'],
        responses: { '200': { description: 'Wallet details' } },
      },
    },
  },
};
