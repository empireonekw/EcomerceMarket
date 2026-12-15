import mongoose from 'mongoose';

const { Schema } = mongoose;

// The CJ product import (lib/cj-import.js), one document. It lives in the database, not in a server process, because
// the site runs several worker processes: any of them can show it, stop it, or take it over when the one running it
// restarts. The worker running it updates heartbeatAt after every product; a job whose heartbeat stops is picked up again.
const cjImportJobSchema = new Schema(
  {
    _id: { type: String, default: 'cj-import' },
    state: { type: String, enum: ['idle', 'running', 'waiting', 'stopped', 'done', 'error'], default: 'idle' },
    perCategory: { type: Number, default: 0 },
    stopRequested: { type: Boolean, default: false },
    imported: { type: Number, default: 0 },
    skipped: { type: Number, default: 0 },
    failed: { type: Number, default: 0 },
    message: { type: String, default: '' },
    lastTitle: { type: String, default: '' },
    lastError: { type: String, default: '' },
    points: { remaining: Number, total: Number, counted: Number, keys: Number }, // CJ's daily API points over the keys seen so far
    owner: { type: String, default: '' }, // the run that has it: "host:pid:run"
    heartbeatAt: { type: Date, default: () => new Date(0) },
    startedAt: Date,
  },
  { timestamps: true, versionKey: false },
);

export default mongoose.models.CjImportJob || mongoose.model('CjImportJob', cjImportJobSchema);
