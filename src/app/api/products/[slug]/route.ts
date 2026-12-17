export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

function optimizeImageUrl(url: string | null): string {
  if (!url || !url.includes('cloudinary.com')) return url || '';
  const parts = url.split('/upload/');
  if (parts.length !== 2) return url;
  return `${parts[0]}/upload/q_auto,f_auto,w_1200/${parts[1]}`;
}

export async function GET(
  request: NextRequest,
  { params }: { params: { slug: string } }
) {
  try {
    const { slug } = params;

    const product = await prisma.product.findUnique({
      where: { slug },
      include: {
        category: true,
        subcategory: true,
        brand: true,
        model: true,
        images: {
          orderBy: { sortOrder: 'asc' },
        },
        specs: {
          orderBy: { sortOrder: 'asc' },
        },
        units: {
          where: { status: 'AVAILABLE' },
          include: {
            conditionGrade: true,
          },
          orderBy: { conditionScore: 'desc' },
        },
        reviews: {
          where: { isApproved: true },
          include: {
            user: {
              select: { name: true, avatarUrl: true },
            },
          },
          orderBy: { createdAt: 'desc' },
          take: 10,
        },
        _count: {
          select: {
            units: { where: { status: 'AVAILABLE' } },
            reviews: { where: { isApproved: true } },
          },
        },
      },
    });

    if (!product) {
      return NextResponse.json(
        { success: false, error: 'Product not found' },
        { status: 404 }
      );
    }

    // Increment view count
    await prisma.product.update({
      where: { id: product.id },
      data: { viewCount: { increment: 1 } },
    });

    // Fetch video/performance/minus/warranty fields via raw SQL (Prisma client may not know about them yet)
    let videoUrl: string | null = null;
    let performanceNotes: string | null = null;
    let minusNotes: string | null = null;
    let warrantyNotes: string | null = null;
    try {
      const rawResult = await prisma.$queryRawUnsafe(
        'SELECT "videoUrl", "performanceNotes", "minusNotes", "warrantyNotes" FROM products WHERE id = $1',
        product.id
      ) as any[];
      if (rawResult && rawResult[0]) {
        videoUrl = rawResult[0].videoUrl || null;
        performanceNotes = rawResult[0].performanceNotes || null;
        minusNotes = rawResult[0].minusNotes || null;
        warrantyNotes = rawResult[0].warrantyNotes || null;
      }
    } catch {}

    // Transform response
    // Optimize all image URLs
    const optimizedImages = product.images.map((img: any) => ({
      ...img,
      url: optimizeImageUrl(img.url),
    }));

    // Build image URL arrays for frontend
    const allImageUrls = optimizedImages.map((img: any) => img.url).filter(Boolean);

    const transformedProduct = {
      ...product,
      videoUrl,
      performanceNotes,
      minusNotes,
      warrantyNotes,
      imageBase64: allImageUrls[0] || null,
      images: allImageUrls,
      allImages: allImageUrls,
      stock: product._count.units,
      availableUnits: product._count.units,
      supplier: "",
      status: product._count.units === 0 ? "SOLD_OUT" : "ACTIVE",
      condition: product.units?.[0]?.conditionGrade?.name || "Grade A",
      totalReviews: product._count.reviews,
      units: product.units.map((unit: any) => ({
        id: unit.id,
        unitSku: unit.unitSku,
        conditionGrade: unit.conditionGrade,
        conditionScore: unit.conditionScore,
        conditionNotes: unit.conditionNotes,
        batteryHealth: unit.batteryHealth,
        sellingPrice: unit.sellingPrice,
        mainPhoto: unit.mainPhoto,
      })),
      _count: undefined,
    };

    const response = NextResponse.json({
      success: true,
      data: transformedProduct,
    });
    response.headers.set('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=1800');
    return response;
  } catch (error) {
    console.error('Product detail API error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to fetch product' },
      { status: 500 }
    );
  }
}
