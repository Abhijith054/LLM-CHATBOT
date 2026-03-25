import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getCurrentUser } from '@/lib/auth';

// POST - Sync all database data to knowledge base
export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const syncedEntries: any[] = [];
    let totalSynced = 0;

    // Helper function to create or update knowledge entry
    async function syncKnowledgeEntry(
      source: string,
      type: string,
      name: string,
      text: string,
      imageUrl?: string | null
    ) {
      // Check if entry already exists (by source and name)
      const existing = await prisma.knowledge.findFirst({
        where: {
          source: source,
          name: name,
        },
      });

      if (existing) {
        // Update existing entry
        const updated = await prisma.knowledge.update({
          where: { id: existing.id },
          data: {
            type,
            text,
            imageUrl: imageUrl || null,
            updatedAt: new Date(),
          },
        });
        syncedEntries.push({ action: 'updated', entry: updated });
      } else {
        // Create new entry
        const created = await prisma.knowledge.create({
          data: {
            source,
            type,
            name,
            text,
            imageUrl: imageUrl || null,
          },
        });
        syncedEntries.push({ action: 'created', entry: created });
      }
      totalSynced++;
    }

    // 1. Sync Staff data
    const staff = await prisma.staff.findMany({
      where: { status: 'ACTIVE' },
    });
    for (const member of staff) {
      let text = `Name: ${member.name}\nDepartment: ${member.department}\nDesignation: ${member.designation}`;
      if (member.qualifications) text += `\nQualifications: ${member.qualifications}`;
      if (member.email) text += `\nEmail: ${member.email}`;
      if (member.phone) text += `\nPhone: ${member.phone}`;
      
      await syncKnowledgeEntry(
        'SYNC_Staff',
        'Administrative',
        `${member.name} - ${member.department}`,
        text,
        member.avatarUrl
      );
    }

    // 2. Sync Rooms data
    const rooms = await prisma.room.findMany();
    for (const room of rooms) {
      let text = `Room Code: ${room.roomCode}\nBuilding: ${room.buildingName}\nFloor: ${room.floor}`;
      if (room.textDirections) text += `\nDirections: ${room.textDirections}`;
      if (room.latitude && room.longitude) {
        text += `\nLocation: ${room.latitude}, ${room.longitude}`;
      }
      
      await syncKnowledgeEntry(
        'SYNC_Rooms',
        'General Info',
        `Room ${room.roomCode} - ${room.buildingName}`,
        text,
        room.imageUrl
      );
    }

    // 3. Sync Fees data
    const fees = await prisma.fee.findMany();
    // Group fees by program and academic year
    const feeGroups: { [key: string]: typeof fees } = {};
    for (const fee of fees) {
      const key = `${fee.programName}_${fee.academicYear}`;
      if (!feeGroups[key]) feeGroups[key] = [];
      feeGroups[key].push(fee);
    }

    for (const [key, programFees] of Object.entries(feeGroups)) {
      const [programName, academicYear] = key.split('_');
      let text = `Program: ${programName}\nAcademic Year: ${academicYear}\n\nFee Structure:\n`;
      
      for (const fee of programFees) {
        text += `- ${fee.category} (${fee.yearOrSemester}): ${fee.amount} ${fee.currency}\n`;
      }
      
      await syncKnowledgeEntry(
        'SYNC_Fees',
        'Academic',
        `Fees - ${programName} (${academicYear})`,
        text.trim()
      );
    }

    // 4. Sync Contacts data
    const contacts = await prisma.contact.findMany();
    for (const contact of contacts) {
      let text = `Name: ${contact.name}`;
      if (contact.department) text += `\nDepartment: ${contact.department}`;
      if (contact.designation) text += `\nDesignation: ${contact.designation}`;
      if (contact.category) text += `\nCategory: ${contact.category}`;
      if (contact.email) text += `\nEmail: ${contact.email}`;
      if (contact.phone) text += `\nPhone: ${contact.phone}`;
      
      await syncKnowledgeEntry(
        'SYNC_Contacts',
        contact.category || 'Administrative',
        `${contact.name}${contact.department ? ` - ${contact.department}` : ''}`,
        text
      );
    }

    // 5. Sync Class Timetable data
    const classTimetables = await prisma.classTimetable.findMany();
    // Group by program and semester
    const timetableGroups: { [key: string]: typeof classTimetables } = {};
    for (const timetable of classTimetables) {
      const key = `${timetable.programName}_${timetable.semester}`;
      if (!timetableGroups[key]) timetableGroups[key] = [];
      timetableGroups[key].push(timetable);
    }

    for (const [key, timetables] of Object.entries(timetableGroups)) {
      const [programName, semester] = key.split('_');
      let text = `Program: ${programName}\nSemester: ${semester}\n\nClass Schedule:\n`;
      
      const dayGroups: { [day: string]: typeof timetables } = {};
      for (const t of timetables) {
        if (!dayGroups[t.dayOfWeek]) dayGroups[t.dayOfWeek] = [];
        dayGroups[t.dayOfWeek].push(t);
      }

      for (const [day, dayTimetables] of Object.entries(dayGroups)) {
        text += `\n${day}:\n`;
        for (const t of dayTimetables.sort((a, b) => a.period.localeCompare(b.period))) {
          text += `  Period ${t.period}: ${t.subject}`;
          if (t.faculty) text += ` (Faculty: ${t.faculty})`;
          if (t.room) text += ` (Room: ${t.room})`;
          text += `\n`;
        }
      }
      
      await syncKnowledgeEntry(
        'SYNC_ClassTimetable',
        'Academic',
        `Class Timetable - ${programName} Semester ${semester}`,
        text.trim()
      );
    }

    // 6. Sync Exam Timetable data
    const examTimetables = await prisma.examTimetable.findMany();
    // Group by program and semester
    const examGroups: { [key: string]: typeof examTimetables } = {};
    for (const exam of examTimetables) {
      const key = `${exam.programName}_${exam.semester}`;
      if (!examGroups[key]) examGroups[key] = [];
      examGroups[key].push(exam);
    }

    for (const [key, exams] of Object.entries(examGroups)) {
      const [programName, semester] = key.split('_');
      let text = `Program: ${programName}\nSemester: ${semester}\n\nExam Schedule:\n`;
      
      for (const exam of exams.sort((a, b) => 
        new Date(a.examDate).getTime() - new Date(b.examDate).getTime()
      )) {
        const examDate = new Date(exam.examDate).toLocaleDateString();
        text += `\n${exam.examName} - ${exam.subject}`;
        text += `\n  Date: ${examDate}`;
        text += `\n  Time: ${exam.startTime} - ${exam.endTime}`;
        if (exam.room) text += `\n  Room: ${exam.room}`;
        text += `\n`;
      }
      
      await syncKnowledgeEntry(
        'SYNC_ExamTimetable',
        'Academic',
        `Exam Timetable - ${programName} Semester ${semester}`,
        text.trim()
      );
    }

    // 7. Sync Academic PDFs data
    const academicPdfs = await prisma.academicPdf.findMany();
    // Group by category or semester
    const pdfGroups: { [key: string]: typeof academicPdfs } = {};
    for (const pdf of academicPdfs) {
      const key = pdf.category || pdf.semester || 'General';
      if (!pdfGroups[key]) pdfGroups[key] = [];
      pdfGroups[key].push(pdf);
    }

    for (const [key, pdfs] of Object.entries(pdfGroups)) {
      let text = `Category: ${key}\n\nAcademic Materials:\n`;
      
      for (const pdf of pdfs) {
        text += `\n${pdf.title}`;
        if (pdf.description) text += `\nDescription: ${pdf.description}`;
        if (pdf.semester) text += `\nSemester: ${pdf.semester}`;
        if (pdf.subject) text += `\nSubject: ${pdf.subject}`;
        text += `\nFile: ${pdf.fileUrl}\n`;
      }
      
      await syncKnowledgeEntry(
        'SYNC_AcademicPdfs',
        'Academic',
        `Academic PDFs - ${key}`,
        text.trim()
      );
    }

    // Audit log
    await prisma.auditLog.create({
      data: {
        actorId: user.userId,
        action: 'KNOWLEDGE_SYNC',
        entityType: 'Knowledge',
        severity: 'INFO',
      },
    });

    return NextResponse.json({
      success: true,
      message: `Successfully synced ${totalSynced} entries to knowledge base`,
      totalSynced,
      details: {
        staff: staff.length,
        rooms: rooms.length,
        fees: Object.keys(feeGroups).length,
        contacts: contacts.length,
        classTimetables: Object.keys(timetableGroups).length,
        examTimetables: Object.keys(examGroups).length,
        academicPdfs: Object.keys(pdfGroups).length,
      },
      syncedEntries: syncedEntries.slice(0, 10), // Return first 10 for preview
    });
  } catch (error: any) {
    console.error('Knowledge sync error:', error);
    return NextResponse.json(
      { 
        error: error?.message || 'Internal server error',
        code: error?.code || 'UNKNOWN_ERROR',
      },
      { status: 500 }
    );
  }
}