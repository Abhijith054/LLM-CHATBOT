import { prisma } from './prisma';

/**
 * Check if message is a simple greeting
 */
export function isGreeting(message: string): boolean {
  const lowerMessage = message.toLowerCase().trim();
  const greetingPatterns = [
    /^(hi|hello|hey|greetings|good morning|good afternoon|good evening|sup|what's up|wassup)$/i,
    /^(hi|hello|hey)\s*[!.]*$/i,
    /^(hi|hello|hey)\s+(there|everyone|all)$/i,
  ];
  
  return greetingPatterns.some(pattern => pattern.test(lowerMessage));
}

/**
 * Intent detection - improved keyword-based classification
 */
export function detectIntent(message: string): string {
  const lowerMessage = message.toLowerCase();
  
  // Check for greetings first
  if (isGreeting(message)) {
    return 'GREETING';
  }
  
  // Fees intent - expanded keywords
  if (lowerMessage.includes('fee') || lowerMessage.includes('tuition') || 
      lowerMessage.includes('payment') || lowerMessage.includes('cost') ||
      lowerMessage.includes('price') || lowerMessage.includes('charges')) {
    return 'FEES_INFO';
  }
  
  // Staff/Faculty intent - expanded keywords and department abbreviations
  if (lowerMessage.includes('teacher') || lowerMessage.includes('professor') || 
      lowerMessage.includes('hod') || lowerMessage.includes('faculty') || 
      lowerMessage.includes('staff') || lowerMessage.includes('head') ||
      lowerMessage.includes('faculties') || lowerMessage.includes('facult') ||
      lowerMessage.includes('cse') || lowerMessage.includes('computer science') ||
      lowerMessage.includes('me') || lowerMessage.includes('mechanical') ||
      lowerMessage.includes('ee') || lowerMessage.includes('electrical') ||
      lowerMessage.includes('department') || lowerMessage.includes('dept')) {
    return 'STAFF_INFO';
  }
  
  // Directions intent
  if (lowerMessage.includes('where') || lowerMessage.includes('location') || 
      lowerMessage.includes('room') || lowerMessage.includes('building') || 
      lowerMessage.includes('directions') || lowerMessage.includes('find') ||
      lowerMessage.includes('how to reach') || lowerMessage.includes('how to get')) {
    return 'DIRECTIONS';
  }
  
  // Events intent
  if (lowerMessage.includes('event') || lowerMessage.includes('announcement') || 
      lowerMessage.includes('news') || lowerMessage.includes('upcoming')) {
    return 'EVENTS_INFO';
  }
  
  // Admission intent
  if (lowerMessage.includes('admission') || lowerMessage.includes('admit') ||
      lowerMessage.includes('enroll') || lowerMessage.includes('enrollment') ||
      lowerMessage.includes('apply') || lowerMessage.includes('application')) {
    return 'ADMISSION_INFO';
  }
  
  // Timetable intent
  if (lowerMessage.includes('timetable') || lowerMessage.includes('schedule') ||
      lowerMessage.includes('class time') || lowerMessage.includes('when is class') ||
      lowerMessage.includes('what time') || lowerMessage.includes('period')) {
    return 'TIMETABLE_INFO';
  }
  
  // Exam intent
  if (lowerMessage.includes('exam') || lowerMessage.includes('examination') ||
      lowerMessage.includes('test') || lowerMessage.includes('when is exam') ||
      lowerMessage.includes('exam date') || lowerMessage.includes('exam schedule')) {
    return 'EXAM_INFO';
  }
  
  return 'GENERAL_INFO';
}

/**
 * Get all available departments from staff records
 */
export async function getAvailableDepartments(): Promise<string[]> {
  try {
    const allStaff = await prisma.staff.findMany({
      where: {
        status: 'ACTIVE',
      },
      select: {
        department: true,
      },
      distinct: ['department'],
    });
    
    const departments = allStaff
      .map(s => s.department)
      .filter(dept => dept && dept.trim().length > 0)
      .sort();
    
    return departments;
  } catch (error) {
    console.error('Error fetching departments:', error);
    return [];
  }
}

/**
 * Check if a query mentions a department
 */
export function hasDepartmentMention(query: string, conversationHistory?: Array<{ content: string }>): boolean {
  const queryLower = query.toLowerCase();
  
  // Department keywords and abbreviations
  const departmentKeywords = [
    'cse', 'computer science', 'cs',
    'me', 'mechanical', 'mechanical engineering',
    'ee', 'electrical', 'electrical engineering',
    'ece', 'electronics', 'electronics and communication',
    'civil', 'civil engineering',
    'it', 'information technology',
    'department', 'dept',
  ];
  
  // Check current query
  const hasDeptInQuery = departmentKeywords.some(keyword => queryLower.includes(keyword));
  if (hasDeptInQuery) return true;
  
  // Check conversation history for department mentions
  if (conversationHistory && conversationHistory.length > 0) {
    const recentHistory = conversationHistory.slice(-4); // Last 4 messages
    for (const msg of recentHistory) {
      const msgLower = msg.content.toLowerCase();
      if (departmentKeywords.some(keyword => msgLower.includes(keyword))) {
        return true;
      }
    }
  }
  
  return false;
}

/**
 * Check if query is asking about staff but is too generic (needs department clarification)
 * Enhanced to handle HOD and similar ambiguous queries better
 */
export function needsDepartmentClarification(query: string, conversationHistory?: Array<{ content: string }>): boolean {
  const queryLower = query.toLowerCase().trim();
  
  // Check if it's a staff-related query
  const isStaffQuery = queryLower.includes('staff') || 
                       queryLower.includes('faculty') || 
                       queryLower.includes('teacher') || 
                       queryLower.includes('professor') ||
                       queryLower.includes('faculties') ||
                       queryLower.includes('hod') ||
                       queryLower.includes('head of department') ||
                       queryLower.includes('head') ||
                       queryLower === 'hod' || // Just "hod"
                       queryLower === 'head' || // Just "head"
                       queryLower.match(/^(who is|what is|tell me about|show me|find|get|search for)\s+(the\s+)?(hod|head)/i); // "who is hod", "what is the head"
  
  if (!isStaffQuery) return false;
  
  // If it has department mention, don't need clarification
  if (hasDepartmentMention(query, conversationHistory)) return false;
  
  // If it's asking about all staff or administration, don't need clarification
  if (queryLower.includes('all') || 
      queryLower.includes('administration') || 
      queryLower.includes('admin') ||
      queryLower.includes('administrative')) {
    return false;
  }
  
  // Check if it mentions a specific staff name (if so, don't need department)
  // Look for patterns that suggest a specific person name (2+ capitalized words, or common name patterns)
  const namePatterns = /\b([A-Z][a-z]+ [A-Z][a-z]+|[A-Z][a-z]+ [A-Z]\. [A-Z][a-z]+|Dr\. [A-Z][a-z]+|Mr\. [A-Z][a-z]+|Mrs\. [A-Z][a-z]+|Ms\. [A-Z][a-z]+)/;
  const hasSpecificName = namePatterns.test(query) || 
                         // Check if query has 2+ words that could be a name (not common staff keywords)
                         (queryLower.split(/\s+/).length >= 2 && 
                          !queryLower.match(/^(tell|me|about|show|list|give|get|find|search|what|who|which|where|when|how|staff|faculty|teacher|professor|hod|head)/));
  
  if (hasSpecificName) return false;
  
  // Special handling for HOD/Head queries - these ALWAYS need clarification if no department
  const isHodQuery = queryLower === 'hod' || 
                     queryLower === 'head' ||
                     queryLower.includes('hod') || 
                     queryLower.includes('head of department') ||
                     queryLower.match(/^(who is|what is|tell me about|show me|find|get|search for)\s+(the\s+)?(hod|head)/i);
  
  if (isHodQuery && !hasDepartmentMention(query, conversationHistory)) {
    return true; // HOD queries without department ALWAYS need clarification
  }
  
  // If it's a generic staff query without department, ALWAYS needs clarification
  // This includes queries like "tell me about staff", "who are the faculty", "show me teachers", "hod", etc.
  return true;
}

/**
 * Get the type of clarification needed for better user prompts
 * Returns what was asked about (hod, staff, faculty, etc.)
 */
export function getClarificationType(query: string): string {
  const queryLower = query.toLowerCase().trim();
  
  if (queryLower.includes('hod') || queryLower.includes('head of department') || queryLower === 'hod' || queryLower === 'head') {
    return 'hod';
  }
  if (queryLower.includes('faculty') || queryLower.includes('faculties')) {
    return 'faculty';
  }
  if (queryLower.includes('teacher') || queryLower.includes('teachers')) {
    return 'teacher';
  }
  if (queryLower.includes('professor') || queryLower.includes('professors')) {
    return 'professor';
  }
  if (queryLower.includes('staff')) {
    return 'staff';
  }
  
  return 'staff/faculty';
}

/**
 * Query staff information from database with in-memory filtering (SQLite friendly)
 */
export async function getStaffInfo(query: string, conversationHistory?: Array<{ content: string }>): Promise<any[]> {
  const queryLower = query.toLowerCase().trim();
  
  // Extract department and other context from conversation history if not in current query
  // This helps answer follow-up questions like "what about the HOD?" when department was mentioned earlier
  let combinedQuery = queryLower;
  if (conversationHistory && conversationHistory.length > 0) {
    // Check last 6 messages for better context (allows for multiple back-and-forth)
    const recentHistory = conversationHistory.slice(-6).reverse(); // Get last 6, reverse for chronological order
    
    // Extract department mentions
    for (const msg of recentHistory) {
      const msgLower = msg.content.toLowerCase();
      // If previous message mentions a department, include it in search
      if (msgLower.match(/\b(cse|cs|computer science|me|mechanical|ee|electrical|ece|electronics|civil|it|information technology|artificial intelligence)\b/)) {
        combinedQuery = `${combinedQuery} ${msgLower}`;
        break; // Use first department found
      }
    }
    
    // Also check for staff names mentioned in previous messages (for follow-up questions)
    if (queryLower.includes('hod') || queryLower.includes('head') || 
        queryLower.includes('faculty') || queryLower.includes('staff') ||
        queryLower.match(/^(what about|tell me about|and|also|more about)\s/)) {
      // This might be a follow-up, include more context from previous messages
      const previousContext = recentHistory.map(m => m.content.toLowerCase()).join(' ');
      if (previousContext.length > 0) {
        combinedQuery = `${combinedQuery} ${previousContext.substring(0, 200)}`; // Add context but limit length
      }
    }
  }
  
  // Extract meaningful words from query (remove common stop words)
  const stopWords = new Set(['tell', 'me', 'about', 'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could', 'should', 'may', 'might', 'must', 'can', 'this', 'that', 'these', 'those', 'what', 'which', 'who', 'whom', 'whose', 'where', 'when', 'why', 'how', 'show', 'give', 'get', 'find', 'search', 'look', 'for', 'information', 'info', 'details', 'detail']);
  
  // Split query into words and filter out stop words
  const queryWords = combinedQuery.split(/\s+/).filter(word => 
    word.length > 1 && !stopWords.has(word)
  );
  
  // Also keep the full query for matching
  const searchTerms = queryWords.length > 0 ? [...queryWords, combinedQuery] : [combinedQuery];
  
  // Department abbreviation mapping
  const deptMap: { [key: string]: string[] } = {
    'cse': ['computer science', 'cs'],
    'cs': ['computer science', 'cse'],
    'me': ['mechanical', 'mechanical engineering'],
    'ee': ['electrical', 'electrical engineering'],
    'ece': ['electronics', 'electronics and communication'],
    'it': ['information technology'],
    'civil': ['civil engineering'],
  };
  
  // Expand department abbreviations
  const expandedTerms: string[] = [...searchTerms];
  for (const [abbr, fullNames] of Object.entries(deptMap)) {
    if (combinedQuery.includes(abbr)) {
      expandedTerms.push(...fullNames);
    }
  }
  
  // SQLite doesn't support case-insensitive mode, so fetch all active staff
  const allStaff = await prisma.staff.findMany({
    where: {
      status: 'ACTIVE',
    },
    take: 100, // Get more to filter better
  });
  
  // Special handling for administration/admin office queries
  const isAdministrationQuery = queryLower.includes('administration') || 
                                queryLower.includes('admin') || 
                                queryLower.includes('administrative') ||
                                queryLower.includes('admin office') ||
                                queryLower.includes('administration office') ||
                                queryLower.includes('admin staff') ||
                                queryLower.includes('administrative staff');
  
  if (isAdministrationQuery) {
    // Filter for administration-related staff
    const adminStaff = allStaff.filter((staff) => {
      const deptLower = staff.department.toLowerCase();
      const desigLower = staff.designation.toLowerCase();
      // Match administration department or administrative designations
      return deptLower.includes('administration') || 
             deptLower.includes('admin') ||
             desigLower.includes('administrator') ||
             desigLower.includes('admin') ||
             desigLower.includes('principal') ||
             desigLower.includes('director') ||
             desigLower.includes('registrar') ||
             desigLower.includes('vice principal') ||
             desigLower.includes('dean');
    });
    
    if (adminStaff.length > 0) {
      console.log(`Administration query: Found ${adminStaff.length} administration staff`);
      return adminStaff.slice(0, 10); // Return up to 10 for administration queries
    }
  }
  
  // IMPORTANT: Do NOT return staff for generic queries without department
  // If the query is generic (just asking about staff/faculty without department),
  // return empty array so the system will ask for department clarification
  // Only return staff if:
  // 1. Department is mentioned in query or history
  // 2. It's asking about administration/admin
  // 3. It's asking about "all" staff
  // 4. A specific staff name is mentioned
  
  const hasDeptInQueryOrHistory = hasDepartmentMention(query, conversationHistory);
  const isAskingForAll = queryLower.includes('all');
  const isAdminQuery = queryLower.includes('administration') || 
                       queryLower.includes('admin') ||
                       queryLower.includes('administrative');
  
  // Check for specific name patterns
  const namePatterns = /\b([A-Z][a-z]+ [A-Z][a-z]+|[A-Z][a-z]+ [A-Z]\. [A-Z][a-z]+|Dr\. [A-Z][a-z]+|Mr\. [A-Z][a-z]+|Mrs\. [A-Z][a-z]+|Ms\. [A-Z][a-z]+)/;
  const hasSpecificName = namePatterns.test(query);
  
  // If it's a generic staff query without department, name, or "all", return empty
  if ((queryLower.includes('facult') || queryLower.includes('staff') || queryLower.includes('teacher') || queryLower.includes('professor')) &&
      !hasDeptInQueryOrHistory && 
      !isAskingForAll && 
      !isAdminQuery && 
      !hasSpecificName) {
    // Return empty array - system should ask for department
    return [];
  }
  
  // Filter for case-insensitive matches - improved matching
  const filtered = allStaff.filter((staff) => {
    const nameLower = staff.name.toLowerCase();
    const deptLower = staff.department.toLowerCase();
    const desigLower = staff.designation.toLowerCase();
    const emailLower = (staff.email || '').toLowerCase();
    
    // Split staff name into words for better matching
    const staffNameWords = nameLower.split(/\s+/).filter(w => w.length > 1);
    
    // Check if any search term matches
    const matches = expandedTerms.some(term => {
      if (!term || term.length < 2) return false;
      
      // Direct name match (highest priority)
      if (nameLower.includes(term)) return true;
      
      // Match individual name words (e.g., "jeena" or "george" matches "Jeena George")
      if (staffNameWords.some(word => word.includes(term) || term.includes(word))) return true;
      
      // Match if all query words are found in staff name (for multi-word names)
      if (queryWords.length > 1) {
        const allWordsMatch = queryWords.every(qWord => 
          staffNameWords.some(sWord => sWord.includes(qWord) || qWord.includes(sWord))
        );
        if (allWordsMatch) return true;
      }
      
      // Department, designation, email matches
      return deptLower.includes(term) || 
             desigLower.includes(term) ||
             emailLower.includes(term);
    });
    
    return matches;
  });
  
  // Log search results for debugging
  if (filtered.length > 0) {
    console.log(`Staff search for "${query}": Found ${filtered.length} matches`, filtered.map(s => s.name));
  } else {
    console.log(`Staff search for "${query}": No matches found. Query words:`, queryWords, 'Search terms:', searchTerms);
  }
  
  // If no specific match found, check if we should return results
  // Only return staff if department is mentioned or it's a specific query
  // Reuse variables already defined above (hasDeptInQueryOrHistory, isAskingForAll, isAdminQuery, hasSpecificName)
  
  // If filtered results exist, return them
  if (filtered.length > 0) {
    return filtered.slice(0, 5);
  }
  
  // If no results and it's a generic staff query without department, return empty
  // This ensures the system asks for department clarification
  if ((queryLower.includes('facult') || queryLower.includes('staff') || queryLower.includes('teacher') || queryLower.includes('professor')) &&
      !hasDeptInQueryOrHistory && 
      !isAskingForAll && 
      !isAdminQuery && 
      !hasSpecificName) {
    return []; // Return empty - system should ask for department
  }
  
  // For other cases (like "all staff"), return limited results
  if (isAskingForAll || isAdminQuery) {
    return allStaff.slice(0, 5);
  }
  
  return []; // Default: return empty if no match
}

/**
 * Query fee information from database with in-memory case-insensitive filtering
 */
export async function getFeeInfo(query: string): Promise<any[]> {
  const queryLower = query.toLowerCase();
  
  // SQLite doesn't support case-insensitive mode, so fetch all fees
  // and filter in memory
  const allFees = await prisma.fee.findMany({
    take: 100, // Get more to filter for better accuracy
    orderBy: { academicYear: 'desc' }, // Most recent first
  });
  
  // If query is very generic (just asking about fees), return all fees
  if (queryLower.includes('fee') || queryLower.includes('payment') || queryLower.includes('tuition') || queryLower.includes('cost')) {
    if (queryLower.length < 25) {
      return allFees.slice(0, 5); // Limit to 5 to prevent context overflow
    }
  }
  
  // Filter for case-insensitive matches - use original query, not cleaned
  const filtered = allFees.filter((fee) => {
    const programLower = (fee.programName || '').toLowerCase();
    const yearLower = (fee.academicYear || '').toLowerCase();
    const categoryLower = (fee.category || '').toLowerCase();
    
    return programLower.includes(queryLower) || 
           yearLower.includes(queryLower) || 
           categoryLower.includes(queryLower);
  });
  
  // If no specific match but query mentions fees, return all
  if (filtered.length === 0 && (queryLower.includes('fee') || queryLower.includes('payment'))) {
    return allFees.slice(0, 5); // Limit to 5 to prevent context overflow
  }
  
  return filtered.length > 0 ? filtered.slice(0, 5) : []; // Limit to 5 to prevent context overflow
}

/**
 * Query room/location information from database with in-memory filtering
 * Returns the most relevant room or null
 */
export async function getRoomDirections(query: string): Promise<any | null> {
  const queryLower = query.toLowerCase();
  
  // Clean query - remove common words
  const cleanQuery = queryLower.replace(/\b(all|the|tell|me|about|show|find|where|is|location|locations|room|rooms|building|buildings)\b/g, '').trim();
  
  // SQLite doesn't support case-insensitive mode, so fetch all rooms
  // and filter in memory
  const allRooms = await prisma.room.findMany({
    take: 100, // Get more to filter for better accuracy
  });
  
  // If query is too generic, return null (let user be more specific)
  if (!cleanQuery || cleanQuery.length < 2) {
    return null;
  }
  
  // Try to find by room code first (exact match preferred)
  const roomByCode = allRooms.find((room) => 
    room.roomCode.toLowerCase().includes(cleanQuery)
  );
  
  if (roomByCode) return roomByCode;
  
  // Then try building name
  const roomByBuilding = allRooms.find((room) => 
    room.buildingName.toLowerCase().includes(cleanQuery)
  );
  
  if (roomByBuilding) return roomByBuilding;
  
  // Try floor if query matches
  const roomByFloor = allRooms.find((room) => 
    room.floor.toLowerCase().includes(cleanQuery)
  );
  
  return roomByFloor || null;
}

/**
 * Query class timetable information from database
 */
export async function getClassTimetable(query: string): Promise<any[]> {
  const queryLower = query.toLowerCase();
  
  // Fetch all class timetables
  const allTimetables = await prisma.classTimetable.findMany({
    take: 100,
  });
  
  // Filter based on query terms
  const filtered = allTimetables.filter((tt) => {
    const programLower = (tt.programName || '').toLowerCase();
    const semesterLower = (tt.semester || '').toLowerCase();
    const subjectLower = (tt.subject || '').toLowerCase();
    const dayLower = (tt.dayOfWeek || '').toLowerCase();
    const facultyLower = (tt.faculty || '').toLowerCase();
    const roomLower = (tt.room || '').toLowerCase();
    
    // Clean query - remove common words
    const cleanQuery = queryLower.replace(/\b(all|the|tell|me|about|show|list|timetable|schedule|class)\b/g, '').trim();
    
    return programLower.includes(cleanQuery) ||
           semesterLower.includes(cleanQuery) ||
           subjectLower.includes(cleanQuery) ||
           dayLower.includes(cleanQuery) ||
           facultyLower.includes(cleanQuery) ||
           roomLower.includes(cleanQuery) ||
           (cleanQuery.length < 3 && queryLower.includes('timetable')); // Generic timetable query
  });
  
  return filtered.slice(0, 5); // Limit to 5 to prevent context overflow // Limit to 10 to prevent context overflow
}

/**
 * Query exam timetable information from database
 */
export async function getExamTimetable(query: string): Promise<any[]> {
  const queryLower = query.toLowerCase();
  
  // Fetch all exam timetables
  const allExams = await prisma.examTimetable.findMany({
    take: 100,
    orderBy: { examDate: 'asc' },
  });
  
  // Filter based on query terms
  const filtered = allExams.filter((exam) => {
    const programLower = (exam.programName || '').toLowerCase();
    const semesterLower = (exam.semester || '').toLowerCase();
    const examNameLower = (exam.examName || '').toLowerCase();
    const subjectLower = (exam.subject || '').toLowerCase();
    const roomLower = (exam.room || '').toLowerCase();
    
    // Clean query - remove common words
    const cleanQuery = queryLower.replace(/\b(all|the|tell|me|about|show|list|exam|examination|timetable|schedule)\b/g, '').trim();
    
    return programLower.includes(cleanQuery) ||
           semesterLower.includes(cleanQuery) ||
           examNameLower.includes(cleanQuery) ||
           subjectLower.includes(cleanQuery) ||
           roomLower.includes(cleanQuery) ||
           (cleanQuery.length < 3 && (queryLower.includes('exam') || queryLower.includes('timetable')));
  });
  
  return filtered.slice(0, 5); // Limit to 5 to prevent context overflow // Limit to 10 to prevent context overflow
}

/**
 * Query contact information from database with in-memory filtering
 */
export async function getContactInfo(query: string): Promise<any[]> {
  const queryLower = query.toLowerCase();
  
  // Fetch all contacts
  const allContacts = await prisma.contact.findMany({
    take: 50,
    orderBy: { priority: 'desc' },
  });
  
  // If query is very generic or mentions contacts, return all
  if (queryLower.includes('contact') && queryLower.length < 15) {
    return allContacts.slice(0, 5); // Limit to 5 to prevent context overflow
  }
  
  // Filter for case-insensitive matches - use original query, not cleaned
  const filtered = allContacts.filter((contact) => {
    const nameLower = (contact.name || '').toLowerCase();
    const deptLower = (contact.department || '').toLowerCase();
    const desigLower = (contact.designation || '').toLowerCase();
    const emailLower = (contact.email || '').toLowerCase();
    const phoneLower = (contact.phone || '').toLowerCase();
    const categoryLower = (contact.category || '').toLowerCase();
    
    // Use original query for matching - more lenient
    return nameLower.includes(queryLower) ||
           deptLower.includes(queryLower) ||
           desigLower.includes(queryLower) ||
           emailLower.includes(queryLower) ||
           phoneLower.includes(queryLower) ||
           categoryLower.includes(queryLower);
  });
  
  return filtered.slice(0, 5); // Limit to 5 to prevent context overflow
}

/**
 * Query academic PDF information from database with in-memory filtering
 */
export async function getAcademicPdfInfo(query: string): Promise<any[]> {
  const queryLower = query.toLowerCase();
  
  // Fetch all academic PDFs
  const allPdfs = await prisma.academicPdf.findMany({
    take: 50,
    orderBy: { createdAt: 'desc' },
  });
  
  // If query is very generic, return recent PDFs
  if (queryLower.includes('pdf') || queryLower.includes('academic') || queryLower.includes('document')) {
    if (queryLower.length < 15) {
      return allPdfs.slice(0, 10);
    }
  }
  
  // Filter for case-insensitive matches - use original query
  const filtered = allPdfs.filter((pdf) => {
    const titleLower = (pdf.title || '').toLowerCase();
    const descLower = (pdf.description || '').toLowerCase();
    const semesterLower = (pdf.semester || '').toLowerCase();
    const subjectLower = (pdf.subject || '').toLowerCase();
    const categoryLower = (pdf.category || '').toLowerCase();
    
    // Use original query for matching - more lenient
    return titleLower.includes(queryLower) ||
           descLower.includes(queryLower) ||
           semesterLower.includes(queryLower) ||
           subjectLower.includes(queryLower) ||
           categoryLower.includes(queryLower);
  });
  
  return filtered.slice(0, 5); // Limit to 5 to prevent context overflow
}

