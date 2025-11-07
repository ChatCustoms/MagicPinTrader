# API Testing Examples

Test the API endpoints using curl or tools like Postman/Insomnia.

## Authentication

### Register a New User
```bash
curl -X POST http://localhost:3000/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{
    "name": "John Collector",
    "email": "john@example.com",
    "password": "securepass123"
  }'
```

### Sign In (NextAuth)
Use the browser to sign in at `http://localhost:3000/api/auth/signin`
Or integrate with your UI using NextAuth client methods.

## Pins

### Create a Pin
```bash
curl -X POST http://localhost:3000/api/pins \
  -H "Content-Type: application/json" \
  -H "Cookie: next-auth.session-token=YOUR_SESSION_TOKEN" \
  -d '{
    "title": "Mickey Mouse 50th Anniversary Pin",
    "description": "Limited edition commemorative pin",
    "releaseYear": 2021,
    "isLimitedEdition": true,
    "editionSize": 500,
    "manufacturer": "Disney",
    "finish": "Enamel",
    "priceOriginal": 14.99,
    "acquisition": {
      "source": "Disney Store",
      "location": "Magic Kingdom",
      "date": "2021-10-01T00:00:00Z",
      "pricePaid": 14.99
    }
  }'
```

### List Pins (with filters)
```bash
# All pins (paginated)
curl http://localhost:3000/api/pins

# Limited editions only
curl "http://localhost:3000/api/pins?isLimitedEdition=true"

# Search by text
curl "http://localhost:3000/api/pins?search=mickey"

# Filter by year
curl "http://localhost:3000/api/pins?releaseYear=2021"

# Multiple filters
curl "http://localhost:3000/api/pins?isLimitedEdition=true&releaseYear=2021&sortBy=editionSize&sortOrder=asc&limit=50"
```

### Get Single Pin
```bash
curl http://localhost:3000/api/pins/PIN_ID
```

### Update Pin
```bash
curl -X PATCH http://localhost:3000/api/pins/PIN_ID \
  -H "Content-Type: application/json" \
  -H "Cookie: next-auth.session-token=YOUR_SESSION_TOKEN" \
  -d '{
    "editionSize": 450,
    "description": "Updated description"
  }'
```

### Delete Pin
```bash
curl -X DELETE http://localhost:3000/api/pins/PIN_ID \
  -H "Cookie: next-auth.session-token=YOUR_SESSION_TOKEN"
```

## Lookups

### Create Character
```bash
curl -X POST http://localhost:3000/api/lookup/characters \
  -H "Content-Type: application/json" \
  -H "Cookie: next-auth.session-token=YOUR_SESSION_TOKEN" \
  -d '{"name": "Mickey Mouse"}'
```

### List Characters
```bash
# All characters
curl http://localhost:3000/api/lookup/characters

# Search
curl "http://localhost:3000/api/lookup/characters?search=mickey"
```

### Create Franchise
```bash
curl -X POST http://localhost:3000/api/lookup/franchises \
  -H "Content-Type: application/json" \
  -H "Cookie: next-auth.session-token=YOUR_SESSION_TOKEN" \
  -d '{"name": "Mickey & Friends"}'
```

### Create Set
```bash
curl -X POST http://localhost:3000/api/lookup/sets \
  -H "Content-Type: application/json" \
  -H "Cookie: next-auth.session-token=YOUR_SESSION_TOKEN" \
  -d '{
    "name": "Magic Kingdom 50th Anniversary",
    "year": 2021,
    "notes": "Commemorative set for the park anniversary"
  }'
```

### Create Tag
```bash
curl -X POST http://localhost:3000/api/lookup/tags \
  -H "Content-Type: application/json" \
  -H "Cookie: next-auth.session-token=YOUR_SESSION_TOKEN" \
  -d '{"name": "castle"}'
```

## Pin with Relations

### Create Pin with Sets, Characters, and Tags
First, create the lookups (or use existing IDs), then:

```bash
curl -X POST http://localhost:3000/api/pins \
  -H "Content-Type: application/json" \
  -H "Cookie: next-auth.session-token=YOUR_SESSION_TOKEN" \
  -d '{
    "title": "Cinderella Castle Pin",
    "releaseYear": 2021,
    "isLimitedEdition": true,
    "editionSize": 300,
    "franchiseId": "FRANCHISE_ID",
    "setIds": ["SET_ID_1", "SET_ID_2"],
    "characterIds": ["CHAR_ID_1", "CHAR_ID_2"],
    "tagIds": ["TAG_ID_1", "TAG_ID_2"],
    "photoUrls": [
      "https://res.cloudinary.com/your-cloud/image/upload/v1234567890/pins/pin1.jpg"
    ]
  }'
```

## Trading

### List Pin for Trade
```bash
curl -X POST http://localhost:3000/api/trade \
  -H "Content-Type: application/json" \
  -H "Cookie: next-auth.session-token=YOUR_SESSION_TOKEN" \
  -d '{
    "pinId": "PIN_ID",
    "note": "Looking to trade for Frozen pins"
  }'
```

### View All Trade Listings
```bash
# All listings
curl http://localhost:3000/api/trade

# Only listed (not pending/traded)
curl "http://localhost:3000/api/trade?status=LISTED"

# User's listings
curl "http://localhost:3000/api/trade?userId=USER_ID"
```

### Update Trade Status
```bash
curl -X PATCH http://localhost:3000/api/trade/LISTING_ID \
  -H "Content-Type: application/json" \
  -H "Cookie: next-auth.session-token=YOUR_SESSION_TOKEN" \
  -d '{
    "status": "TRADED",
    "note": "Successfully traded!"
  }'
```

### Delete Trade Listing
```bash
curl -X DELETE http://localhost:3000/api/trade/LISTING_ID \
  -H "Cookie: next-auth.session-token=YOUR_SESSION_TOKEN"
```

## CSV Import

### Import Pins from CSV (Dry Run)
```bash
curl -X POST http://localhost:3000/api/import/csv \
  -H "Content-Type: application/json" \
  -H "Cookie: next-auth.session-token=YOUR_SESSION_TOKEN" \
  -d '{
    "dryRun": true,
    "rows": [
      {
        "title": "Test Pin 1",
        "releaseYear": "2021",
        "isLimitedEdition": "true",
        "editionSize": "500",
        "manufacturer": "Disney",
        "franchise": "Mickey & Friends",
        "sets": "50th Anniversary, Castle Collection",
        "characters": "Mickey Mouse, Minnie Mouse",
        "tags": "castle, limited",
        "source": "Disney Store",
        "pricePaid": "24.99"
      },
      {
        "title": "Test Pin 2",
        "releaseYear": "2022",
        "isLimitedEdition": "false",
        "franchise": "Frozen",
        "characters": "Elsa, Anna",
        "tags": "princess"
      }
    ]
  }'
```

### Import for Real
```bash
# Same as above but set "dryRun": false
```

## Cloudinary Upload

### Get Upload Signature
```bash
curl -X POST http://localhost:3000/api/upload/signature \
  -H "Content-Type: application/json" \
  -H "Cookie: next-auth.session-token=YOUR_SESSION_TOKEN" \
  -d '{
    "folder": "pins"
  }'

# Response includes signature, timestamp, cloudName, apiKey
# Use these to upload directly to Cloudinary from client
```

### Upload to Cloudinary (Client-Side)
```javascript
// In your React component
const uploadImage = async (file) => {
  // Get signature from your API
  const sigData = await fetch('/api/upload/signature', {
    method: 'POST',
    body: JSON.stringify({ folder: 'pins' }),
  }).then(r => r.json());

  // Upload to Cloudinary
  const formData = new FormData();
  formData.append('file', file);
  formData.append('signature', sigData.signature);
  formData.append('timestamp', sigData.timestamp);
  formData.append('api_key', sigData.apiKey);
  formData.append('folder', sigData.folder);

  const res = await fetch(
    `https://api.cloudinary.com/v1_1/${sigData.cloudName}/image/upload`,
    {
      method: 'POST',
      body: formData,
    }
  );

  const data = await res.json();
  return data.secure_url; // Use this URL in your pin creation
};
```

## Complex Queries

### Pins in a Specific Set
```bash
curl "http://localhost:3000/api/pins?setId=SET_ID"
```

### Limited Editions under 100 copies
```bash
curl "http://localhost:3000/api/pins?isLimitedEdition=true&maxEditionSize=100"
```

### All Pins for a Character
```bash
curl "http://localhost:3000/api/pins?characterId=CHAR_ID"
```

### Searching Within a Franchise
```bash
curl "http://localhost:3000/api/pins?franchiseId=FRANCHISE_ID&search=castle"
```

## Testing Workflow

1. **Register user** → Get session
2. **Create lookups** (characters, franchises, sets, tags)
3. **Create pins** with relations
4. **Upload photos** to Cloudinary, add URLs to pins
5. **List pins for trade**
6. **Update trade status**
7. **Import bulk pins** via CSV

## Using Postman/Insomnia

1. Import this as a collection
2. Set up environment variables:
   - `BASE_URL`: http://localhost:3000
   - `SESSION_TOKEN`: Your auth session token
3. Use {{BASE_URL}} in requests
4. Set Cookie header: `next-auth.session-token={{SESSION_TOKEN}}`

## Browser DevTools

To get your session token:
1. Sign in via the app
2. Open DevTools > Application > Cookies
3. Copy the value of `next-auth.session-token`
4. Use in API calls

## Notes

- All endpoints except `/api/auth/register` require authentication
- Pin creators and admins can modify/delete pins
- Trade listings can only be modified by their creator
- CSV import auto-creates missing lookups
- Duplicate UPC/SKUs update existing pins instead of creating new ones
