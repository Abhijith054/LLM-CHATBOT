import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;
    const email = searchParams.get('email') || 'chatbot.prc2025@gmail.com';

    // Find user
    const user = await prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        passwordHash: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    return NextResponse.json({
      userExists: !!user,
      user: user
        ? {
            id: user.id,
            name: user.name,
            email: user.email,
            role: user.role,
            hashLength: user.passwordHash?.length,
            hashPrefix: user.passwordHash?.substring(0, 10),
            hashFormat: user.passwordHash?.startsWith('$2a$') || user.passwordHash?.startsWith('$2b$') ? 'bcrypt' : 'unknown',
            createdAt: user.createdAt,
            updatedAt: user.updatedAt,
          }
        : null,
      searchedEmail: email,
      timestamp: new Date().toISOString(),
    });
  } catch (error: any) {
    return NextResponse.json(
      {
        error: error?.message || 'Unknown error',
        userExists: false,
        timestamp: new Date().toISOString(),
      },
      { status: 500 }
    );
  }
}

