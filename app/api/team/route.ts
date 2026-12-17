import { NextResponse } from 'next/server';
import { getTeamMembersCollection } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const collection = await getTeamMembersCollection();
    const members = await collection.find({}).project({ _id: 0, name: 1, title: 1, slug: 1, bio: 1, profileImage: 1, linkedin: 1, facebook: 1, instagram: 1, order: 1 }).toArray();
    return NextResponse.json(members);
  } catch (error) {
        return NextResponse.json(
      { error: 'Failed to fetch team members' },
      { status: 500 }
    );
  }
}


