import mongoose, { Document, Schema } from 'mongoose';

export type TournamentType = 'free' | 'paid' | 'daily' | 'championship' | 'sponsored';
export type TournamentStatus =
  | 'draft'
  | 'published'
  | 'registration_open'
  | 'registration_closed'
  | 'full'
  | 'paused'
  | 'in_progress'
  | 'completed'
  | 'cancelled'
  | 'archived';

export interface IPrizeAllocation {
  position: number;
  label: string;
  amount: number;
  percentage?: number;
}

export interface ITournament extends Document {
  _id: mongoose.Types.ObjectId;
  title: string;
  slug: string;
  shortDescription: string;
  fullRules: string;
  bannerUrl?: string;
  tournamentType: TournamentType;
  structureType: 'single_match' | 'multi_round';
  gameModeId: mongoose.Types.ObjectId;
  gameModeCode: string;
  teamSize: number;
  registrationUnit: 'player' | 'team';
  region: string;
  map: string;
  organizerName: string;
  sponsorName?: string;
  isFeatured: boolean;
  isInviteOnly: boolean;
  requiresApproval: boolean;
  allowManualSlotSelection: boolean;
  waitingListEnabled: boolean;
  checkInEnabled: boolean;
  totalCapacity: number;
  lobbyCount: number;
  slotsPerLobby: number;
  maxRegistrationsPerAccount: number;
  entryFee: number;
  entryFeeUnit: 'player' | 'team';
  prizePoolType: 'fixed' | 'sponsored' | 'calculated' | 'mixed';
  isGuaranteedPrize: boolean;
  totalPrizePool: number;
  sponsorContribution: number;
  platformFeePercent: number;
  prizeDistribution: IPrizeAllocation[];
  mvpAwardAmount: number;
  refundPolicy: string;
  scoringProfileId: mongoose.Types.ObjectId;
  scoringSnapshot: {
    profileName: string;
    version: number;
    pointsPerKill: number;
    placementPoints: Record<string, number>;
    tieBreakerOrder: string[];
  };
  timezone: string;
  registrationOpensAt: Date;
  registrationClosesAt: Date;
  checkInStartsAt?: Date;
  checkInEndsAt?: Date;
  startsAt: Date;
  endsAt?: Date;
  disputeWindowMinutes: number;
  status: TournamentStatus;
  createdBy: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const prizeAllocationSchema = new Schema<IPrizeAllocation>(
  {
    position: { type: Number, required: true, min: 1 },
    label: { type: String, required: true },
    amount: { type: Number, required: true, min: 0 },
    percentage: { type: Number, min: 0, max: 100 },
  },
  { _id: false }
);

const tournamentSchema = new Schema<ITournament>(
  {
    title: { type: String, required: true, trim: true, maxlength: 140 },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    shortDescription: { type: String, required: true, maxlength: 400 },
    fullRules: { type: String, required: true },
    bannerUrl: { type: String },
    tournamentType: {
      type: String,
      enum: ['free', 'paid', 'daily', 'championship', 'sponsored'],
      required: true,
    },
    structureType: {
      type: String,
      enum: ['single_match', 'multi_round'],
      default: 'single_match',
    },
    gameModeId: { type: Schema.Types.ObjectId, ref: 'GameMode', required: true },
    gameModeCode: { type: String, required: true },
    teamSize: { type: Number, required: true, min: 1 },
    registrationUnit: { type: String, enum: ['player', 'team'], required: true },
    region: { type: String, default: 'Bangladesh / Asia' },
    map: { type: String, default: 'Bermuda' },
    organizerName: { type: String, default: 'E SPORTS Hub Official' },
    sponsorName: { type: String },
    isFeatured: { type: Boolean, default: false },
    isInviteOnly: { type: Boolean, default: false },
    requiresApproval: { type: Boolean, default: false },
    allowManualSlotSelection: { type: Boolean, default: false },
    waitingListEnabled: { type: Boolean, default: true },
    checkInEnabled: { type: Boolean, default: false },
    totalCapacity: { type: Number, required: true, min: 2 },
    lobbyCount: { type: Number, required: true, min: 1 },
    slotsPerLobby: { type: Number, required: true, min: 2 },
    maxRegistrationsPerAccount: { type: Number, default: 1, min: 1 },
    entryFee: { type: Number, default: 0, min: 0 },
    entryFeeUnit: { type: String, enum: ['player', 'team'], default: 'player' },
    prizePoolType: {
      type: String,
      enum: ['fixed', 'sponsored', 'calculated', 'mixed'],
      default: 'fixed',
    },
    isGuaranteedPrize: { type: Boolean, default: false },
    totalPrizePool: { type: Number, default: 0, min: 0 },
    sponsorContribution: { type: Number, default: 0, min: 0 },
    platformFeePercent: { type: Number, default: 0, min: 0, max: 50 },
    prizeDistribution: { type: [prizeAllocationSchema], default: [] },
    mvpAwardAmount: { type: Number, default: 0, min: 0 },
    refundPolicy: {
      type: String,
      default:
        '100% refund if cancelled by organizer or before registration closes. No refund after room details are published or for no-show.',
    },
    scoringProfileId: { type: Schema.Types.ObjectId, ref: 'ScoringProfile', required: true },
    scoringSnapshot: {
      profileName: { type: String, required: true },
      version: { type: Number, required: true },
      pointsPerKill: { type: Number, required: true },
      placementPoints: { type: Schema.Types.Mixed, required: true },
      tieBreakerOrder: { type: [String], default: ['booyah', 'placement_points', 'kills'] },
    },
    timezone: { type: String, default: 'Asia/Dhaka' },
    registrationOpensAt: { type: Date, required: true },
    registrationClosesAt: { type: Date, required: true },
    checkInStartsAt: { type: Date },
    checkInEndsAt: { type: Date },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date },
    disputeWindowMinutes: { type: Number, default: 30, min: 0 },
    status: {
      type: String,
      enum: [
        'draft',
        'published',
        'registration_open',
        'registration_closed',
        'full',
        'paused',
        'in_progress',
        'completed',
        'cancelled',
        'archived',
      ],
      default: 'draft',
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

tournamentSchema.index({ status: 1, startsAt: 1 });
tournamentSchema.index({ tournamentType: 1, status: 1 });
tournamentSchema.index({ isFeatured: 1, status: 1 });

export const Tournament = mongoose.model<ITournament>('Tournament', tournamentSchema);
