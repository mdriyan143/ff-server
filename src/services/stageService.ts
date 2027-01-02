import mongoose, { ClientSession } from 'mongoose';
import { TournamentStage } from '../models/TournamentStage';

/** Where a stage sits in its tournament. A tournament with one stage is both first and last. */
export async function stagePosition(
  tournamentId: mongoose.Types.ObjectId,
  stageId: mongoose.Types.ObjectId | undefined,
  session: ClientSession | null = null
): Promise<{ isFirst: boolean; isLast: boolean }> {
  const stages = await TournamentStage.find({ tournamentId })
    .sort({ order: 1 })
    .select('_id')
    .session(session);
  const index = stages.findIndex((s) => String(s._id) === String(stageId));
  if (index === -1) return { isFirst: true, isLast: true };
  return { isFirst: index === 0, isLast: index === stages.length - 1 };
}
