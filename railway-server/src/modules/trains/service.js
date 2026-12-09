/**
 * Admin train management: create, edit, delete (ARCHITECTURE §2 — the
 * trains module owns writes to `trains`, and through them `coaches` +
 * `seats`).
 *
 * Creating a train generates its fixed coach layout: one Coach per
 * physical coach (`SH1`, `SH2`, … per class) and one Seat per seat —
 * availability math reads exactly these documents (inventory §8).
 *
 * The layout is immutable once the train has trips: regenerating seats
 * under an operating trip would silently reassign seats that bookings
 * already reference (DATABASE.md §3.3/§3.4). Deactivate instead — 409
 * says so in words the admin UI shows verbatim.
 *
 * `days` and `stops` are NOT train fields — they live on the route
 * (ARCHITECTURE §2), so this service ignores them if a client sends them.
 */
import { collections } from '../../models/index.js';
import { CLASS_CODES } from '../../models/coach.js';
import { exists, insertDoc, insertDocs, setPatch } from '../../utils/documents.js';
import { badRequest, conflict, notFound } from '../../utils/httpError.js';

const CLASS_PREFIX = { AC_SITTING: 'AC', SNIGDHA: 'SN', SHOVAN: 'SH' };
const TYPE_VALUES = ['Express', 'Intercity', 'Special'];
const NUMBER_RE = /^[A-Z0-9]{2,10}$/;
const MAX_COACHES_PER_CLASS = 50;
const MAX_SEATS_PER_COACH = 200;

function normalizeNumber(raw) {
  const number = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  if (!NUMBER_RE.test(number)) {
    throw badRequest('Train number must be 2–10 letters or digits (e.g. 1002).');
  }
  return number;
}

function validateName(raw) {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (!name) throw badRequest('Train name is required.');
  if (name.length > 80) throw badRequest('Train name must be 80 characters or fewer.');
  return name;
}

function validateType(raw) {
  const type = raw === undefined || raw === null || raw === '' ? 'Express' : raw;
  if (!TYPE_VALUES.includes(type)) {
    throw badRequest('Type must be Express, Intercity or Special.');
  }
  return type;
}

/** Validate the class rows the admin form produces. */
function normalizeClasses(raw) {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw badRequest('Add at least one travel class.');
  }
  const seen = new Set();
  return raw.map((row, i) => {
    const classCode = row?.classCode;
    if (!CLASS_CODES.includes(classCode)) {
      throw badRequest(`Class ${i + 1}: choose a valid class.`);
    }
    if (seen.has(classCode)) {
      throw badRequest(`Class ${i + 1}: ${classCode} is listed twice.`);
    }
    seen.add(classCode);
    const coaches = Number(row?.coaches);
    const seatsPerCoach = Number(row?.seatsPerCoach);
    if (!Number.isInteger(coaches) || coaches < 1 || coaches > MAX_COACHES_PER_CLASS) {
      throw badRequest(`Class ${i + 1}: coaches must be a whole number between 1 and 50.`);
    }
    if (!Number.isInteger(seatsPerCoach) || seatsPerCoach < 1 || seatsPerCoach > MAX_SEATS_PER_COACH) {
      throw badRequest(`Class ${i + 1}: seats per coach must be a whole number between 1 and 200.`);
    }
    return { classCode, coaches, seatsPerCoach };
  });
}

/** Group a train's coaches back into the class rows the UI displays. */
async function classesOf(trainId) {
  const coaches = await collections.coaches
    .find({ trainId })
    .sort({ sortOrder: 1 })
    .toArray();
  const classes = [];
  for (const c of coaches) {
    let group = classes.find((g) => g.classCode === c.classCode);
    if (!group) {
      group = { classCode: c.classCode, coaches: 0, seatsPerCoach: c.seatCount };
      classes.push(group);
    }
    group.coaches += 1;
  }
  return classes;
}

function publicTrain(doc, classes) {
  return {
    number: doc.number,
    name: doc.name,
    type: doc.type,
    active: doc.active,
    classes,
  };
}

function sameLayout(a, b) {
  const key = (list) =>
    [...list]
      .sort((x, y) => x.classCode.localeCompare(y.classCode))
      .map((g) => `${g.classCode}:${g.coaches}x${g.seatsPerCoach}`)
      .join('|');
  return key(a) === key(b);
}

/** Generate coaches + seats for a train (called on create and layout edits). */
async function generateLayout(trainId, classes) {
  const coachDocs = [];
  let sortOrder = 0;
  for (const row of classes) {
    const prefix = CLASS_PREFIX[row.classCode];
    for (let j = 1; j <= row.coaches; j += 1) {
      coachDocs.push({
        trainId,
        coachCode: `${prefix}${j}`,
        classCode: row.classCode,
        seatCount: row.seatsPerCoach,
        features: {},
        sortOrder,
      });
      sortOrder += 1;
    }
  }
  const coaches = await insertDocs(collections.coaches, coachDocs);

  const seatDocs = [];
  for (const coach of coaches) {
    for (let s = 1; s <= coach.seatCount; s += 1) {
      seatDocs.push({
        coachId: coach._id,
        seatNumber: String(s),
        position: 'MIDDLE',
        sortOrder: s,
      });
    }
  }
  await insertDocs(collections.seats, seatDocs);
}

/** Remove a train's layout (seats first, then coaches). */
async function clearLayout(trainId) {
  const coaches = await collections.coaches
    .find({ trainId }, { projection: { _id: 1 } })
    .toArray();
  if (coaches.length > 0) {
    await collections.seats.deleteMany({ coachId: { $in: coaches.map((c) => c._id) } });
  }
  await collections.coaches.deleteMany({ trainId });
}

/** GET /admin/trains — every train with its class layout joined in. */
export async function listTrains() {
  const trains = await collections.trains.find().sort({ number: 1 }).toArray();
  const result = [];
  for (const train of trains) {
    result.push(publicTrain(train, await classesOf(train._id)));
  }
  return { trains: result };
}

/** POST /admin/trains — creates the train and generates its layout. */
export async function createTrain(body = {}) {
  const number = normalizeNumber(body.number);
  const name = validateName(body.name);
  const type = validateType(body.type);
  const classes = normalizeClasses(body.classes);

  const existing = await collections.trains.findOne({ number });
  if (existing) throw conflict(`Train ${number} already exists.`);

  let train = null;
  try {
    train = await insertDoc(collections.trains, { number, name, type, active: true });
    await generateLayout(train._id, classes);
  } catch (err) {
    // Best-effort rollback — never leave orphan coaches behind.
    if (train) {
      await clearLayout(train._id).catch(() => {});
      await collections.trains.deleteOne({ _id: train._id }).catch(() => {});
    }
    if (err?.code === 11000) throw conflict(`Train ${number} already exists.`);
    throw err;
  }

  return publicTrain(train, classes);
}

/**
 * PATCH /admin/trains/:number — partial update of name/type/active, plus
 * `classes` (regenerates the layout only while the train has no trips).
 */
export async function updateTrain(rawNumber, body = {}) {
  const number = normalizeNumber(rawNumber);
  if (body.number !== undefined && body.number !== null && body.number !== '') {
    if (normalizeNumber(body.number) !== number) {
      throw badRequest('Train number cannot be changed.');
    }
  }

  const train = await collections.trains.findOne({ number });
  if (!train) throw notFound(`Train ${number} not found.`);

  const hasName = body.name !== undefined;
  const hasType = body.type !== undefined;
  const hasActive = body.active !== undefined;
  const hasClasses = body.classes !== undefined && body.classes !== null;
  if (!hasName && !hasType && !hasActive && !hasClasses) {
    throw badRequest('Nothing to update — provide name, type, active and/or classes.');
  }

  const patch = {};
  if (hasName) patch.name = validateName(body.name);
  if (hasType) patch.type = validateType(body.type);
  if (hasActive) {
    if (typeof body.active !== 'boolean') throw badRequest('active must be true or false.');
    patch.active = body.active;
  }

  let nextClasses = null;
  if (hasClasses) {
    nextClasses = normalizeClasses(body.classes);
    const current = await classesOf(train._id);
    if (!sameLayout(current, nextClasses)) {
      const hasTrips = await exists(collections.trips, { trainId: train._id });
      if (hasTrips) {
        throw conflict(
          `Train ${number} has scheduled trips — its coach layout cannot be changed. Deactivate it instead.`,
        );
      }
    } else {
      nextClasses = null; // layout identical — nothing to regenerate
    }
  }

  const updated = { ...train, ...patch };
  if (Object.keys(patch).length > 0) {
    await collections.trains.updateOne({ _id: train._id }, { $set: setPatch(patch) });
  }

  if (nextClasses) {
    await clearLayout(train._id);
    await generateLayout(train._id, nextClasses);
    return publicTrain(updated, nextClasses);
  }

  return publicTrain(updated, await classesOf(train._id));
}

/** DELETE /admin/trains/:number — 409 while any trip references it. */
export async function deleteTrain(rawNumber) {
  const number = normalizeNumber(rawNumber);

  const train = await collections.trains.findOne({ number });
  if (!train) throw notFound(`Train ${number} not found.`);

  const hasTrips = await exists(collections.trips, { trainId: train._id });
  if (hasTrips) {
    throw conflict(
      `Train ${number} has scheduled trips and cannot be deleted. Deactivate it instead.`,
    );
  }

  await clearLayout(train._id);
  await collections.trains.deleteOne({ _id: train._id });
  return { number };
}
