import { Lobby } from '../models/Lobby';
import { Match } from '../models/Match';
import { MatchResult } from '../models/MatchResult';
import { Registration } from '../models/Registration';
import { Slot } from '../models/Slot';
import { Tournament } from '../models/Tournament';
import { TournamentStage } from '../models/TournamentStage';

const ORGANIZER = 'E SPORTS Hub Practice';

/** One-time cleanup: deletes the free practice matches and everything that belongs to them. */
export async function removeSampleMatches(): Promise<number> {
  const ids = await Tournament.find({ organizerName: ORGANIZER, entryFee: 0 }).distinct('_id');
  if (ids.length === 0) return 0;

  const filter = { tournamentId: { $in: ids } };
  await Registration.deleteMany(filter);
  await MatchResult.deleteMany(filter);
  await Slot.deleteMany(filter);
  await Lobby.deleteMany(filter);
  await Match.deleteMany(filter);
  await TournamentStage.deleteMany(filter);
  // Tournaments go last, so an interrupted cleanup is picked up again
  await Tournament.deleteMany({ _id: { $in: ids } });
  return ids.length;
}
