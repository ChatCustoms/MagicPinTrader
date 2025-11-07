// Shared type definitions for the application
import { Prisma } from '@prisma/client';

// Pin with all relations (for detail view)
export type PinWithRelations = Prisma.PinGetPayload<{
  include: {
    photos: true;
    franchise: true;
    sets: {
      include: {
        set: true;
      };
    };
    characters: {
      include: {
        character: true;
      };
    };
    tags: {
      include: {
        tag: true;
      };
    };
    acquisition: true;
    tradeListings: {
      include: {
        user: {
          select: {
            id: true;
            name: true;
            email: true;
          };
        };
      };
    };
    pricePoints: true;
    createdBy: {
      select: {
        id: true;
        name: true;
        email: true;
      };
    };
  };
}>;

// Pin for list view (with minimal relations)
export type PinListItem = Prisma.PinGetPayload<{
  include: {
    photos: true;
    franchise: true;
    sets: {
      include: {
        set: true;
      };
    };
    characters: {
      include: {
        character: true;
      };
    };
    tags: {
      include: {
        tag: true;
      };
    };
    acquisition: true;
  };
}>;

// Trade listing with pin and user
export type TradeListingWithRelations = Prisma.TradeListingGetPayload<{
  include: {
    pin: {
      include: {
        photos: true;
        franchise: true;
        sets: {
          include: {
            set: true;
          };
        };
        characters: {
          include: {
            character: true;
          };
        };
      };
    };
    user: {
      select: {
        id: true;
        name: true;
        email: true;
      };
    };
  };
}>;

// Lookup types with pin counts
export type CharacterWithCount = Prisma.CharacterGetPayload<{
  include: {
    _count: {
      select: {
        pins: true;
      };
    };
  };
}>;

export type FranchiseWithCount = Prisma.FranchiseGetPayload<{
  include: {
    _count: {
      select: {
        pins: true;
      };
    };
  };
}>;

export type SetWithCount = Prisma.SetGetPayload<{
  include: {
    _count: {
      select: {
        pins: true;
      };
    };
  };
}>;

export type TagWithCount = Prisma.TagGetPayload<{
  include: {
    _count: {
      select: {
        pins: true;
      };
    };
  };
}>;

// API Response types
export interface PaginatedResponse<T> {
  data: T[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface ApiError {
  error: string;
  details?: any;
}

// CSV Import types
export interface CsvImportResult {
  dryRun: boolean;
  results: {
    total: number;
    valid: number;
    invalid: number;
    created: number;
    updated: number;
    errors: string[];
  };
  rows?: Array<{
    row: number;
    data: any;
    valid: boolean;
    errors?: string[];
  }>;
  message?: string;
}

// Filter types (for UI components)
export interface PinFilters {
  search?: string;
  releaseYear?: number;
  isLimitedEdition?: boolean;
  manufacturer?: string;
  franchiseId?: string;
  setId?: string;
  characterId?: string;
  tagId?: string;
  minEditionSize?: number;
  maxEditionSize?: number;
  page?: number;
  limit?: number;
  sortBy?: 'createdAt' | 'releaseYear' | 'title' | 'editionSize';
  sortOrder?: 'asc' | 'desc';
}

// Dashboard stats types
export interface DashboardStats {
  totalPins: number;
  limitedEditionCount: number;
  limitedEditionPercentage: number;
  totalSets: number;
  totalCharacters: number;
  totalFranchises: number;
  recentPins: PinListItem[];
  activeTradeListings: number;
}

// Set completion tracking
export interface SetCompletion {
  set: SetWithCount;
  totalPins: number;
  userPins: number;
  completionPercentage: number;
  missingPins: Array<{
    id: string;
    title: string;
  }>;
}
