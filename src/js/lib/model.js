/* Blank novel objects: what File → New and "add scene/chapter" create, and the shape
   migrateNovel() (novel-file.js) fills in for older files. */
import { uuid } from './text.js';
import { t } from '../i18n/index.js';

export function nowISO() { return new Date().toISOString(); }
/** @param {number} n */
export function blankScene(n) {
  return {
    id: uuid(), title: t('model.sceneN', { n: n + 1 }), order: n,
    synopsis: '', target: 0, content: '', markdownContent: '', wordCount: 0,
    povCharacter: null, location: null, timeOfDay: 'unknown', status: 'draft',
    notes: [], createdAt: nowISO(), modifiedAt: nowISO()
  };
}
/** @param {number} n */
export function blankChapter(n) {
  return { id: uuid(), order: n, title: t('model.chapterN', { n: n + 1 }), wordCount: 0, synopsis: '', collapsed: false, scenes: [blankScene(0)] };
}
/* A fresh, empty world map (lives in novel.settings.worldMap). The background
   image is stored inline as a base64 data URL so the map is self-contained and
   works in the browser fallback (no external file to resolve). */
export function blankWorldMap() {
  return {
    backgroundImage: '', imageW: 0, imageH: 0,
    locations: {},              // locationId -> { x, y, visible }; x/y are fractions (0-1) of the image size
    routes: [],
    layers: [],                 // custom drawing layers
    baseLayers: { background: true, locations: true, routes: true, labels: true }
  };
}
/* One .novel file = ONE novel; these top-level keys are exactly what toFileObject() writes.
   fontSize is in px, wordGoal in words; language null = auto-detect from the text. */
/** @param {string} [title] */
export function newNovel(title) {
  return {
    version: '1.0',
    title: title || t('model.untitledNovel'),
    settings: { fontSize: 18, defaultFont: 'Georgia, serif', wordGoal: 80000, customNoteTypes: [], noteTypeColors: {}, worldMap: blankWorldMap(), compilationPresets: [], language: null },
    chapters: [blankChapter(0)],
    characters: [],
    locations: [],
    races: []
  };
}

/**
 * Optional fields are populated by migration or by an editor feature.
 * Keep defaults above as the source of truth for required fields.
 * @typedef {{name:string, at:string, content:string, markdownContent:string}} Snapshot
 * @typedef {Omit<ReturnType<typeof blankScene>, 'povCharacter' | 'location' | 'title'> & {
 *   versions?: Snapshot[], storyDate?: string, storyTime?: string,
 *   povCharacter: string | null, location: string | null, title: string
 * }} Scene
 * @typedef {Omit<ReturnType<typeof blankChapter>, 'scenes'> & {scenes: Scene[]}} Chapter
 * @typedef {Omit<ReturnType<typeof newNovel>['settings'], 'language'> & {
 *   materials?: {id:string, name:string, type:string, data:string}[],
 *   language: string | null, autoVersions?: boolean, smartType?: boolean,
 *   goalUnit?: 'words' | 'chars' | 'sheets', characterGoal?: number,
 *   history?: Record<string, number>, daysOff?: number[], deadline?: string, dailyTarget?: number
 * }} Settings
 * @typedef {Omit<ReturnType<typeof newNovel>, 'chapters' | 'settings' | 'title'> & {
 *   chapters: Chapter[], settings: Settings, title: string
 * }} Novel
 */
