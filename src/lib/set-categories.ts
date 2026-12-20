// Labels for the SetCategory enum, in the order they're offered
export const SET_CATEGORIES = {
  DISNEY_PARKS: 'Disney Parks',
  DISNEY_RESORTS: 'Disney Resorts',
  HIDDEN_MICKEY: 'Hidden Mickey',
  LIMITED_EDITION: 'Limited Edition',
  OPEN_EDITION: 'Open Edition',
  MYSTERY: 'Mystery Collections',
  CHARACTER: 'Character Collections',
  MOVIE: 'Movie Collections',
  HOLIDAY: 'Holiday Collections',
  EVENT_EXCLUSIVE: 'Event Exclusives',
  OTHER: 'Other',
} as const;

export type SetCategoryKey = keyof typeof SET_CATEGORIES;
export const SET_CATEGORY_KEYS = Object.keys(SET_CATEGORIES) as [SetCategoryKey, ...SetCategoryKey[]];
