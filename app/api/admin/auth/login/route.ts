import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyPassword, generateToken, setAuthCookie } from '@/lib/auth';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { email, password } = body;

    // #region agent log
    console.log('[DEBUG] Login attempt started', { email, passwordLength: password?.length, timestamp: new Date().toISOString(), hypothesisId: 'A,B,C,D,E' });
    fetch('http://127.0.0.1:7242/ingest/13f9e9ff-0a27-494d-ab1d-98640d8abdb1',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({location:'app/api/admin/auth/login/route.ts:7',message:'Login attempt started',data:{email,passwordLength:password?.length},timestamp:Date.now(),sessionId:'debug-session',runId:'run1',hypothesisId:'A,B,C,D,E'})}).catch(()=>{});
    // #endregion

    if (!email || !password) {
      return NextResponse.json(
        { error: 'Email and password are required' },
        { status: 400 }
      );
    }

    // Find user
    const user = await prisma.user.findUnique({
      where: { email },
    });

    // #region agent log
    console.log('[DEBUG] User lookup result', { email, userFound: !!user, userId: user?.id, hashLength: user?.passwordHash?.length, hashPrefix: user?.passwordHash?.substring(0, 10), timestamp: new Date().toISOString(), hypothesisId: 'A,B' });
    fetch('http://127.0.0.1:7242/ingest/13f9e9ff-0a27-494d-ab1d-98640d8abdb1',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({location:'app/api/admin/auth/login/route.ts:21',message:'User lookup result',data:{email,userFound:!!user,userId:user?.id,hashLength:user?.passwordHash?.length,hashPrefix:user?.passwordHash?.substring(0,10)},timestamp:Date.now(),sessionId:'debug-session',runId:'run1',hypothesisId:'A,B'})}).catch(()=>{});
    // #endregion

    if (!user) {
      // #region agent log
      console.log('[DEBUG] User not found - returning 401', { email, timestamp: new Date().toISOString(), hypothesisId: 'A' });
      fetch('http://127.0.0.1:7242/ingest/13f9e9ff-0a27-494d-ab1d-98640d8abdb1',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({location:'app/api/admin/auth/login/route.ts:27',message:'User not found - returning 401',data:{email},timestamp:Date.now(),sessionId:'debug-session',runId:'run1',hypothesisId:'A'})}).catch(()=>{});
      // #endregion
      return NextResponse.json(
        { error: 'Invalid credentials' },
        { status: 401 }
      );
    }

    // Verify password
    const isValid = await verifyPassword(password, user.passwordHash);
    
    // #region agent log
    console.log('[DEBUG] Password verification result', { email, isValid, hashLength: user.passwordHash?.length, hashPrefix: user.passwordHash?.substring(0, 10), timestamp: new Date().toISOString(), hypothesisId: 'C,D' });
    fetch('http://127.0.0.1:7242/ingest/13f9e9ff-0a27-494d-ab1d-98640d8abdb1',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({location:'app/api/admin/auth/login/route.ts:35',message:'Password verification result',data:{email,isValid,hashLength:user.passwordHash?.length,hashPrefix:user.passwordHash?.substring(0,10)},timestamp:Date.now(),sessionId:'debug-session',runId:'run1',hypothesisId:'C,D'})}).catch(()=>{});
    // #endregion

    if (!isValid) {
      // #region agent log
      console.log('[DEBUG] Password verification failed - returning 401', { email, hashPrefix: user.passwordHash?.substring(0, 10), timestamp: new Date().toISOString(), hypothesisId: 'C,D' });
      fetch('http://127.0.0.1:7242/ingest/13f9e9ff-0a27-494d-ab1d-98640d8abdb1',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({location:'app/api/admin/auth/login/route.ts:42',message:'Password verification failed - returning 401',data:{email,hashPrefix:user.passwordHash?.substring(0,10)},timestamp:Date.now(),sessionId:'debug-session',runId:'run1',hypothesisId:'C,D'})}).catch(()=>{});
      // #endregion
      return NextResponse.json(
        { error: 'Invalid credentials' },
        { status: 401 }
      );
    }

    // Generate token
    const token = generateToken({
      userId: user.id,
      email: user.email,
      role: user.role,
    });

    // Create audit log
    await prisma.auditLog.create({
      data: {
        actorId: user.id,
        action: 'LOGIN',
        severity: 'INFO',
      },
    });

    // Set cookie
    const response = NextResponse.json({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
    });

    setAuthCookie(response, token);

    return response;
  } catch (error: any) {
    console.error('Login error:', error);
    console.error('Error details:', {
      message: error?.message,
      stack: error?.stack,
      name: error?.name,
    });
    return NextResponse.json(
      { error: error?.message || 'Internal server error', details: process.env.NODE_ENV === 'development' ? error?.stack : undefined },
      { status: 500 }
    );
  }
}

