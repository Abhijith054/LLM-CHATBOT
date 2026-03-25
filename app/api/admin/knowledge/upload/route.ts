import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { writeFile, mkdir } from 'fs/promises';
import { join } from 'path';
import { existsSync } from 'fs';

export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const formData = await request.formData();
    const file = formData.get('file') as File;

    if (!file) {
      return NextResponse.json(
        { error: 'No file provided' },
        { status: 400 }
      );
    }

    // Validate file type
    const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp'];
    if (!allowedTypes.includes(file.type)) {
      return NextResponse.json(
        { error: 'Invalid file type. Only images (JPEG, PNG, GIF, WebP) are allowed.' },
        { status: 400 }
      );
    }

    // Validate file size (max 5MB)
    const maxSize = 5 * 1024 * 1024; // 5MB
    if (file.size > maxSize) {
      return NextResponse.json(
        { error: 'File size exceeds 5MB limit' },
        { status: 400 }
      );
    }

    // Generate unique filename
    const timestamp = Date.now();
    const randomStr = Math.random().toString(36).substring(2, 15);
    const fileExtension = file.name.split('.').pop();
    const filename = `knowledge-${timestamp}-${randomStr}.${fileExtension}`;

    // Try to save to public/uploads directory (works in local dev)
    // In serverless (Vercel), this will fail, so we'll use base64 as fallback
    const publicDir = join(process.cwd(), 'public');
    const uploadsDir = join(publicDir, 'uploads', 'knowledge');
    
    try {
      // Try to create directories and save file
      if (!existsSync(publicDir)) {
        await mkdir(publicDir, { recursive: true });
      }
      if (!existsSync(uploadsDir)) {
        await mkdir(uploadsDir, { recursive: true });
      }

      const filepath = join(uploadsDir, filename);
      const bytes = await file.arrayBuffer();
      const buffer = Buffer.from(bytes);
      await writeFile(filepath, buffer);

      // Return public URL
      const publicUrl = `/uploads/knowledge/${filename}`;
      
      return NextResponse.json({
        success: true,
        url: publicUrl,
        filename: filename,
      });
    } catch (error: any) {
      // If file system operations fail (serverless environment), use base64 encoding
      console.warn('File system write failed (likely serverless environment), using base64:', error.message);
      
      const bytes = await file.arrayBuffer();
      const buffer = Buffer.from(bytes);
      const base64 = buffer.toString('base64');
      const mimeType = file.type || 'image/jpeg';
      
      // Return base64 data URL (can be stored directly in database)
      const base64Url = `data:${mimeType};base64,${base64}`;
      
      return NextResponse.json({
        success: true,
        url: base64Url,
        filename: filename,
        isBase64: true, // Flag to indicate it's base64 (for client handling)
      });
    }
  } catch (error: any) {
    console.error('Image upload error:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to upload image' },
      { status: 500 }
    );
  }
}

