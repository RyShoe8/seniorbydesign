import { NextResponse } from 'next/server';
import { getPortfolioCategoriesCollection } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params: routeParams }: { params: Promise<{ slug: string }> }
) {
  const params = await routeParams;
  try {
    const collection = await getPortfolioCategoriesCollection();
    const category = await collection.findOne({ slug: params.slug });
    
    if (!category) {
      return NextResponse.json(
        { error: 'Category not found' },
        { status: 404 }
      );
    }
    
    return NextResponse.json(category);
  } catch (error) {
    return NextResponse.json(
      { error: 'Failed to fetch category' },
      { status: 500 }
    );
  }
}
