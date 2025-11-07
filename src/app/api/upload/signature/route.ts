import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { generateSignature } from '@/lib/cloudinary';

// POST /api/upload/signature - Generate Cloudinary upload signature
export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json();
    const { folder = 'pins', timestamp } = body;

    const paramsToSign = {
      timestamp: timestamp || Math.round(new Date().getTime() / 1000),
      folder,
    };

    const signature = generateSignature(paramsToSign);

    return NextResponse.json({
      signature,
      timestamp: paramsToSign.timestamp,
      cloudName: process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME,
      apiKey: process.env.CLOUDINARY_API_KEY,
      folder,
    });
  } catch (error) {
    console.error('Error generating signature:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
