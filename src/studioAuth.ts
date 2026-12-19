/**
 * Studio-auth entry point — Node only, no Studio peers.
 *
 * For site API routes that a Sanity Studio calls with its session token (deploy-unblock, specimen
 * regeneration, Analytics). Importing it pulls in nothing from Sanity, React or the reports.
 */
export {
	applyCors,
	clearVerifiedSessions,
	corsOrigins,
	hasRequiredRole,
	isRobotUser,
	requireStudioUser,
	verifyStudioRequest,
	VERIFY_CACHE_MS,
	VERIFY_TIMEOUT_MS,
	type HandlerRequest,
	type HandlerResponse,
	type StudioUser,
	type VerifyResult,
} from './server/studioAuth'
