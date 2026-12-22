import { z } from 'zod'
import { addDays, dayOfWeek, uid, validDate, weekOf, type Profile, type Session } from './model'

const integer = (max: number) => z.number().int().min(0).max(max)
export const planInputSchema = z.object({
  goal: z.enum(['ftp', 'gran-fondo']),
  enduranceTarget: z.string().trim().min(1).max(500).optional(),
  baseline: z.object({
    weeklyMinutes: integer(2400),
    longestMinutes: integer(900),
    demandingDays: integer(7),
    thresholdMinutes: integer(600),
    highMinutes: integer(600),
    interrupted: z.boolean()
  }),
  event: z.object({
    date: z.string().refine(validDate),
    distanceKm: z.number().positive().max(1000),
    elevationM: integer(20000),
    expectedMinutes: z.number().int().positive().max(1440),
    objective: z.enum(['finish', 'target-time']),
    terrain: z.string().trim().min(1).max(500)
  }).optional()
})
export type StructuredPlanInput = z.infer<typeof planInputSchema>

const templates = ['endurance', 'tempo', 'threshold', 'vo2', 'recovery', 'rehearsal', 'upper-strength', 'lower-strength'] as const
const efforts = ['easy', 'endurance', 'tempo', 'threshold', 'vo2', 'strength'] as const
const stepSchema = z.object({
  phase: z.enum(['warmup', 'work', 'recovery', 'cooldown']),
  seconds: z.number().int().min(30).max(28800),
  effort: z.enum(efforts)
})
export const structuredWorkoutSchema = z.object({
  template: z.enum(templates),
  sets: z.array(z.object({ repeats: z.number().int().min(1).max(20), steps: z.array(stepSchema).min(1).max(6) })).min(1).max(8)
})
export type StructuredWorkout = z.infer<typeof structuredWorkoutSchema>
const prescription = structuredWorkoutSchema.extend({
  day: integer(6), purpose: z.string().trim().min(1).max(240)
})
const response = z.object({
  primaryDemand: z.string().trim().min(1).max(200),
  gap: z.string().trim().min(1).max(200),
  progressMarker: z.string().trim().min(1).max(200),
  weeks: z.array(z.object({ sessions: z.array(prescription).max(6) })).min(1).max(12)
})

export const planningMetadataSchema = z.object({
  input: planInputSchema,
  rulesVersion: z.literal(1),
  primaryDemand: z.string(), gap: z.string(), progressMarker: z.string()
})
export type PlanningMetadata = z.infer<typeof planningMetadataSchema>

// Keep the provider schema to the structural subset accepted in strict mode.
const object = (properties: Record<string, object>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false })
const array = (items: object) => ({ type: 'array', items })
const boundedArray = (items: object, minItems: number, maxItems: number) => ({ type: 'array', items, minItems, maxItems })
const choice = (values: readonly string[]) => ({ type: 'string', enum: [...values] })
const number = { type: 'integer' }, string = { type: 'string' }
export const structuredPlanJson = object({
  primaryDemand: string, gap: string, progressMarker: string,
  weeks: array(object({ sessions: array(object({
    day: { type: 'integer', enum: [0, 1, 2, 3, 4, 5, 6] }, purpose: string, template: choice(templates),
    sets: boundedArray(object({ repeats: number, steps: boundedArray(object({
      phase: choice(['warmup', 'work', 'recovery', 'cooldown']), seconds: number, effort: choice(efforts)
    }), 1, 6) }), 1, 8)
  })) }))
})

export function eventPlanWeeks(start: string, eventDate: string): number {
  const days = (Date.parse(eventDate) - Date.parse(start)) / 86400000
  return Math.min(12, Math.ceil(days / 7))
}

export function validateStructuredInput(profile: Profile, start: string, weeks: number, input: StructuredPlanInput) {
  if (!planInputSchema.safeParse(input).success) throw new Error('Review your recent training and event details.')
  const { baseline, event } = input
  if (baseline.longestMinutes > baseline.weeklyMinutes ||
      baseline.thresholdMinutes + baseline.highMinutes > baseline.weeklyMinutes ||
      (!baseline.demandingDays && baseline.thresholdMinutes + baseline.highMinutes > 0) ||
      (baseline.demandingDays && !baseline.weeklyMinutes)) {
    throw new Error('Check that your recent ride and hard-effort minutes fit your typical week.')
  }
  if (input.goal === 'gran-fondo' && event && event.date <= start) {
    throw new Error('Choose a gran fondo date after the plan start.')
  }
  if (input.goal === 'ftp' && event) throw new Error('Remove the event details for an FTP block.')
  if (input.enduranceTarget && (input.goal !== 'gran-fondo' || event)) throw new Error('Use an endurance target for event-free Gran Fondo training only.')
  if (event && weeks > eventPlanWeeks(start, event.date)) throw new Error('End the training block by the gran fondo.')
  const availableDays = Math.min(profile.days.length || 7, profile.sessionsPerWeek ?? 7, 6)
  const minimumSessions = profile.preferences.upper + profile.preferences.lower + 1
  if (minimumSessions > availableDays || minimumSessions * 20 > (profile.hoursPerWeek ?? Infinity) * 60) {
    throw new Error('Your availability cannot fit cycling and the requested strength sessions. Adjust your profile.')
  }
}

export function firstWeekLimits(profile: Profile, { baseline }: StructuredPlanInput) {
  const returning = baseline.interrupted || !baseline.weeklyMinutes
  const weekly = baseline.weeklyMinutes || 40
  const longest = baseline.longestMinutes || 20
  const minutes = Math.min(Math.floor((profile.hoursPerWeek ?? Infinity) * 60), Math.max(20, Math.floor(weekly * (returning && baseline.weeklyMinutes ? .7 : 1))))
  return {
    minutes,
    longest: Math.min(minutes, profile.maxMinutes, Math.max(20, Math.floor(longest * (returning && baseline.longestMinutes ? .75 : 1)))),
    demandingDays: returning ? 0 : Math.min(2, baseline.demandingDays),
    threshold: returning ? 0 : baseline.thresholdMinutes,
    high: returning ? 0 : baseline.highMinutes
  }
}

const titles: Record<StructuredWorkout['template'], string> = {
  endurance: 'Endurance ride', tempo: 'Tempo ride', threshold: 'Threshold intervals',
  vo2: 'VO₂ intervals', recovery: 'Recovery ride', rehearsal: 'Gran fondo rehearsal',
  'upper-strength': 'Upper-body strength', 'lower-strength': 'Lower-body strength'
}
const bands = {
  easy: { watts: [40, 55], rpe: [1, 2] },
  endurance: { watts: [55, 75], rpe: [2, 4] },
  tempo: { watts: [76, 87], rpe: [5, 6] },
  threshold: { watts: [88, 100], rpe: [6, 8] },
  vo2: { watts: [105, 120], rpe: [8, 9] },
  strength: { watts: [], rpe: [4, 6] }
}
export function workoutPowerRange(effort: (typeof efforts)[number], ftp: number): [number,number] | undefined {
  const {watts}=bands[effort]
  return watts.length?[Math.round(ftp*watts[0]/100),Math.round(ftp*watts[1]/100)]:undefined
}
export function workoutTargets(workout: StructuredWorkout, ftp: number | null): string[] {
  return workout.sets.map(set => {
    const steps = set.steps.map(step => {
      const range=ftp?workoutPowerRange(step.effort,ftp):undefined
      const target = range ? `${range[0]}–${range[1]} W` : `RPE ${bands[step.effort].rpe.join('–')}`
      const length = step.seconds % 60 === 0 ? `${step.seconds / 60} min` : `${Math.floor(step.seconds / 60)} min ${step.seconds % 60} s`
      return `${length} ${step.phase} (${target})`
    })
    return set.repeats > 1 ? `${set.repeats} × [${steps.join(' + ')}]` : steps.join(' + ')
  })
}

function isStrength(workout: StructuredWorkout) {
  return workout.template === 'upper-strength' || workout.template === 'lower-strength'
}
function workoutTime(workout: StructuredWorkout) {
  const totals = { warmup: 0, work: 0, recovery: 0, cooldown: 0, threshold: 0, high: 0, tempo: 0 }
  for (const { repeats, steps } of workout.sets) {
    for (const step of steps) {
      const minutes = repeats * step.seconds / 60
      totals[step.phase] += minutes
      if (step.effort === 'threshold') totals.threshold += minutes
      if (step.effort === 'vo2') totals.high += minutes
      if (step.effort === 'tempo') totals.tempo += minutes
    }
  }
  return totals
}
function validStructure(workout: StructuredWorkout) {
  const strength = isStrength(workout)
  const allowed: Record<StructuredWorkout['template'], (typeof efforts)[number][]> = {
    endurance: ['easy', 'endurance'], tempo: ['easy', 'endurance', 'tempo'],
    threshold: ['easy', 'endurance', 'threshold'], vo2: ['easy', 'endurance', 'vo2'],
    recovery: ['easy'], rehearsal: ['easy', 'endurance', 'tempo'],
    'upper-strength': ['easy', 'strength'], 'lower-strength': ['easy', 'strength']
  }
  const required = { endurance: 'endurance', tempo: 'tempo', threshold: 'threshold', vo2: 'vo2', recovery: 'easy',
    rehearsal: 'endurance', 'upper-strength': 'strength', 'lower-strength': 'strength' }
  const steps = workout.sets.flatMap(set => set.steps)
  let phaseOrder=0
  for (const set of workout.sets) {
    for (const step of set.steps) {
      const position=step.phase==='warmup'?0:step.phase==='cooldown'?2:1
      if(position<phaseOrder||(set.repeats>1&&position!==1))return false
      phaseOrder=position
    }
  }
  if (steps.some(step => !allowed[workout.template].includes(step.effort) ||
      (step.phase !== 'work' && step.effort !== 'easy' && step.effort !== 'endurance'))) return false
  if (!steps.some(step => step.phase === 'work' && step.effort === required[workout.template])) return false
  if (strength || !['tempo', 'threshold', 'vo2'].includes(workout.template)) return true
  return steps[0].phase === 'warmup' && steps.at(-1)?.phase === 'cooldown'
}

export function structuredDose(sessions: Session[], longRideMinutes: number) {
  let minutes = 0, longest = 0, threshold = 0, high = 0, tempo = 0, demandingDays = 0
  for (const session of sessions) {
    if (session.kind !== 'cycling') continue
    minutes += session.minutes
    longest = Math.max(longest, session.minutes)
    const time = session.workout ? workoutTime(session.workout) : null
    threshold += time?.threshold ?? 0
    high += time?.high ?? 0
    tempo += time?.tempo ?? 0
    if (isDemanding(session, longRideMinutes)) demandingDays++
  }
  return { minutes, longest, threshold, high, tempo, demandingDays }
}
function isDemanding(session: Session, longRideMinutes: number) {
  if (session.kind !== 'cycling') return session.focus === 'lower'
  if (!session.workout) return session.rpe >= 7
  const time = workoutTime(session.workout)
  return time.threshold > 0 || time.high > 0 || time.tempo >= 15 ||
    (session.minutes >= Math.max(90, longRideMinutes) && time.tempo > 0)
}

export function structuredPlanEnd(start: string, weeks: number, input: StructuredPlanInput) {
  const end = addDays(start, weeks * 7)
  return input.event && input.event.date < end ? input.event.date : end
}

export function validateStructuredSchedule(profile: Profile, start: string, weeks: number, input: StructuredPlanInput, sessions: Session[], retained: Session[]) {
  validateStructuredInput(profile, start, weeks, input)
  const end = structuredPlanEnd(start, weeks, input)
  const limits = firstWeekLimits(profile, input)
  const needsRecovery = (s:Session) => isDemanding(s, limits.longest) ||
    (input.goal === 'gran-fondo' && !input.event && s.kind === 'cycling' && s.minutes >= 90 && s.minutes > limits.longest)
  const occupied = new Set<string>()
  for (const session of sessions) {
    if (!session.workout || !validDate(session.date) || session.date < start || session.date >= end)
      throw new Error('A workout falls outside the training block.')
    if (occupied.has(session.date)) throw new Error(`Two workouts were assigned to ${session.date}.`)
    if (profile.days.length && !profile.days.includes(dayOfWeek(session.date)))
      throw new Error(`A workout falls outside your available days on ${session.date}.`)
    if (session.minutes < 20 || session.minutes > profile.maxMinutes)
      throw new Error(`The ${session.title} on ${session.date} lasts ${session.minutes} minutes. Your allowed range is 20–${profile.maxMinutes} minutes.`)
    occupied.add(session.date)
  }
  const scheduled = [...sessions, ...retained.filter(s => s.status === 'planned' || s.status === 'completed')]
  for (const session of sessions) {
    const week = weekOf(session.date, profile.weekStart)
    const weekSessions = scheduled.filter(s => s.date >= week && s.date < addDays(week, 7))
    if (new Set(weekSessions.map(s => s.date)).size > 6) throw new Error(`The calendar week starting ${week} needs a full rest day.`)
    if (weekSessions.length > (profile.sessionsPerWeek ?? Infinity)) throw new Error(`The calendar week starting ${week} exceeds your session limit.`)
    if (weekSessions.reduce((total, s) => total + s.minutes, 0) > (profile.hoursPerWeek ?? Infinity) * 60) {
      throw new Error(`The calendar week starting ${week} exceeds your available hours.`)
    }
    if (scheduled.some(other => other !== session && (other.date === session.date ||
        (needsRecovery(session) && needsRecovery(other) &&
          (other.date === addDays(session.date, 1) || other.date === addDays(session.date, -1)))))) {
      throw new Error('A workout conflicts with another session or leaves too little recovery between demanding days.')
    }
    if (scheduled.some(other => (session.focus==='lower' && other.kind==='cycling' && isDemanding(other,limits.longest) &&
          other.date===addDays(session.date,2)) ||
        (other.focus==='lower' && session.kind==='cycling' && isDemanding(session,limits.longest) &&
          other.date===addDays(session.date,-2)))) {
      throw new Error('Allow more recovery after lower-body strength before the next demanding ride.')
    }
    if (input.event && session.date >= addDays(input.event.date, -2) && isDemanding(session, limits.longest)) {
      throw new Error('Leave the two days before the gran fondo free of demanding workouts.')
    }
  }
  if(input.event&&end===input.event.date&&input.event.date>=addDays(start,14)){
    const raceWeek=addDays(input.event.date,-7),previousWeek=addDays(raceWeek,-7)
    const taper=structuredDose(sessions.filter(s=>s.date>=raceWeek),limits.longest)
    const previous=structuredDose(sessions.filter(s=>s.date>=previousWeek&&s.date<raceWeek),limits.longest)
    if(previous.minutes>0&&taper.minutes>=previous.minutes)throw new Error('Reduce cycling volume in the final seven days before the gran fondo.')
  }
  let last = limits
  for (let week = 0; week < weeks; week++) {
    const from = addDays(start, 7 * week), to = addDays(from, 7)
    const batch = sessions.filter(s => s.date >= from && s.date < to)
    const dose = structuredDose(batch, limits.longest)
    if (week && input.goal === 'gran-fondo' && !input.event) {
      const previous = structuredDose(sessions.filter(s => s.date >= addDays(from,-7) && s.date < from), limits.longest)
      if (dose.longest > previous.longest && (dose.threshold + dose.tempo > previous.threshold + previous.tempo || dose.high > previous.high)) {
        throw new Error('Increase long ride duration or demanding work in a week, then progress the other later.')
      }
    }
    const firstWeekActual=week?dose:structuredDose([...batch,...retained.filter(s=>s.status==='completed'&&s.date>=from&&s.date<to)], limits.longest)
    if (!week && batch.length>0 && (firstWeekActual.minutes > limits.minutes || firstWeekActual.longest > limits.longest ||
        firstWeekActual.threshold + firstWeekActual.tempo > limits.threshold || firstWeekActual.high > limits.high || firstWeekActual.demandingDays > limits.demandingDays)) {
      throw new Error('Week one exceeds your recent training limits for volume, longest ride or demanding work.')
    }
    if (week && (dose.minutes > last.minutes || dose.longest > last.longest ||
        dose.threshold + dose.tempo > last.threshold || dose.high > last.high || dose.demandingDays > last.demandingDays)) {
      throw new Error('A later week increases cycling volume, demanding work or ride duration too quickly.')
    }
    const fullWeek = to <= end
    for (const focus of ['upper', 'lower'] as const) {
      const count = batch.filter(s => s.focus === focus).length
      const taper = input.event && input.event.date <= to && input.event.date >= from
      if (count > profile.preferences[focus] || (fullWeek && !taper && count !== profile.preferences[focus])) {
        throw new Error('The plan conflicts with your strength frequency.')
      }
    }
    // Progress from the previous prescription, with room to return to a practiced dose after recovery.
    const baseline = input.baseline
    const priorMinutes = Math.max(20, dose.minutes, week && !baseline.interrupted ? limits.minutes : 0)
    const priorLongest = Math.max(20, dose.longest, week && !baseline.interrupted ? limits.longest : 0)
    last = {
      minutes: priorMinutes + Math.max(10, Math.floor(priorMinutes * .1)),
      longest: priorLongest + 15,
      threshold: Math.max(dose.threshold + dose.tempo, week && !baseline.interrupted ? limits.threshold : 0) + 10,
      high: Math.max(dose.high, week && !baseline.interrupted ? limits.high : 0) + 5,
      demandingDays: Math.min(2, Math.max(1, dose.demandingDays))
    }
  }
}

// Some JSON responses wrap a single set as an object or encode the array as JSON.
// Recover only unambiguous representations. All workout rules still apply.
function normalizePlanSets(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || !('weeks' in raw) || !Array.isArray(raw.weeks)) return raw
  return { ...raw, weeks: raw.weeks.map(week => {
    if (!week || typeof week !== 'object' || !Array.isArray(week.sessions)) return week
    return { ...week, sessions: week.sessions.map((session:unknown) => {
      if (!session || typeof session !== 'object' || !('sets' in session)) return session
      let sets:unknown = session.sets
      if (typeof sets === 'string') {
        try { sets = JSON.parse(sets) } catch { return session }
      }
      if (sets && typeof sets === 'object' && !Array.isArray(sets) && 'repeats' in sets && 'steps' in sets) sets = [sets]
      return { ...session, sets }
    }) }
  }) }
}

export function buildStructuredPlan(profile: Profile, start: string, weeks: number, input: StructuredPlanInput, raw: unknown, retained: Session[]) {
  validateStructuredInput(profile, start, weeks, input)
  const parsed = response.safeParse(normalizePlanSets(raw))
  if (!parsed.success) {
    const issue=parsed.error.issues[0]
    const path=issue.path.map(String).join('.')||'plan'
    if (issue.path.at(-1)==='day') throw new Error(`AI returned an invalid day offset (${path}). Each offset must be an integer from 0 to 6.`)
    if (issue.code==='invalid_type') throw new Error(`AI returned an invalid plan field (${path}): expected ${issue.expected}. Request a new preview.`)
    if (issue.code==='too_small'||issue.code==='too_big') throw new Error(`AI returned an invalid plan field (${path}): ${issue.message}`)
    throw new Error(`AI returned an invalid plan field (${path}). Request a new preview.`)
  }
  if (parsed.data.weeks.length !== weeks) throw new Error(`AI returned ${parsed.data.weeks.length} weeks instead of ${weeks}. Request a new preview.`)
  const { primaryDemand, gap, progressMarker } = parsed.data
  const planId = uid()
  const sessions = parsed.data.weeks.flatMap(({ sessions }, index) => sessions.map((item): Session => {
    const { day, purpose, ...workout } = item
    if (!validStructure(workout)) throw new Error(`AI returned an invalid ${workout.template} workout in week ${index+1}. Retry generation to request a new preview.`)
    if (workout.template === 'rehearsal' && input.goal !== 'gran-fondo') throw new Error('An event rehearsal requires a gran fondo goal.')
    if (workout.template === 'rehearsal' && !input.event) throw new Error('Use an endurance workout for event-free fueling practice.')
    const time = workoutTime(workout), strength = isStrength(workout)
    const kind = strength ? 'strength' : 'cycling'
    const focus = strength ? (workout.template === 'upper-strength' ? 'upper' : 'lower') : undefined
    const rpe = time.high ? 8 : time.threshold ? 7 : time.tempo ? 6 : strength ? 5 : workout.template === 'recovery' ? 2 : 4
    const instructions = workout.template === 'rehearsal' ? 'Practice event pacing and your planned fueling during this ride.' : undefined
    return {
      id: uid(), planId, date: addDays(start, index * 7 + day), timezone: profile.timezone,
      title: titles[workout.template], kind, focus, purpose, workout, instructions,
      minutes: time.warmup + time.work + time.recovery + time.cooldown,
      warmup: time.warmup, main: time.work, recovery: time.recovery, cooldown: time.cooldown,
      ftp: strength ? null : profile.ftp, intensity: `RPE ${rpe}`, rpe, status: 'planned'
    }
  }))
  if (!sessions.some(s => s.kind === 'cycling')) throw new Error('AI returned a plan with no cycling workouts.')
  const limits = firstWeekLimits(profile, input)
  if (input.goal === 'ftp' && limits.threshold >= 10 && limits.demandingDays && !sessions.some(s => s.workout?.template === 'threshold')) {
    throw new Error('The FTP plan is missing a sustained threshold workout.')
  }
  const endsAtEvent = input.event && structuredPlanEnd(start, weeks, input) === input.event.date
  if (endsAtEvent && weeks >= 4 && !sessions.some(s => s.workout?.template === 'rehearsal')) {
    throw new Error('The gran fondo plan is missing a pacing and fueling rehearsal.')
  }
  validateStructuredSchedule(profile, start, weeks, input, sessions, retained)
  return {
    sessions: sessions.sort((a, b) => a.date.localeCompare(b.date)),
    explanation: primaryDemand,
    planning: { input, rulesVersion: 1, primaryDemand, gap, progressMarker } satisfies PlanningMetadata
  }
}
