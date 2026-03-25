import Groq from 'groq-sdk';
import { getLanguageInstruction } from './languageDetection';

export type LlmContext = {
  intent: string;
  userMessage: string;
  data?: any; // structured data from DB / knowledge search
  language?: string; // detected language code (en, ml, hi, ta, etc.)
  conversationHistory?: Array<{
    id: string;
    sender: 'user' | 'assistant';
    content: string;
    createdAt: string;
  }>; // Previous messages in the conversation for context
};

const groqApiKey = process.env.GROQ_API_KEY;

if (!groqApiKey) {
  console.warn('GROQ_API_KEY is not set. LLM responses will not be available.');
}

const groq = groqApiKey ? new Groq({ apiKey: groqApiKey }) : null;

export async function callGroqLLM(
  ctx: LlmContext
): Promise<{ answer: string; sources?: any[] }> {
  const { intent, userMessage, data, language = 'en', conversationHistory } = ctx;
  
  // Get language instruction for LLM
  const languageInstruction = getLanguageInstruction(language);

  // ALL SOURCES HAVE EQUAL PRIORITY - Check all available data sources
  const hasKnowledge = data?.knowledge && Array.isArray(data.knowledge) && data.knowledge.length > 0;
  const hasStaff = data?.staff && Array.isArray(data.staff) && data.staff.length > 0;
  const hasFees = data?.fees && Array.isArray(data.fees) && data.fees.length > 0;
  const hasRoom = data?.room;
  const hasClassTimetable = data?.classTimetable && Array.isArray(data.classTimetable) && data.classTimetable.length > 0;
  const hasExamTimetable = data?.examTimetable && Array.isArray(data.examTimetable) && data.examTimetable.length > 0;
  const hasContacts = data?.contacts && Array.isArray(data.contacts) && data.contacts.length > 0;
  const hasAcademicPdfs = data?.academicPdfs && Array.isArray(data.academicPdfs) && data.academicPdfs.length > 0;
  const hasWebSearch = data?.webSearch && Array.isArray(data.webSearch) && data.webSearch.length > 0;
  
  // Check if images are available (from metadata)
  const hasImages = data?.metadata?.hasImages === true;
  const imageInfo = data?.metadata?.imageInfo || [];
  const imageCount = data?.metadata?.imageCount || 0;
  
  // Check if department clarification is needed
  const needsDeptClarification = data?.metadata?.needsDepartmentClarification === true;
  const availableDepartments = data?.metadata?.availableDepartments || [];
  const clarificationType = data?.metadata?.clarificationType || '';

  // Format knowledge base entries - PRIORITIZED: Admin-provided content
  // Show top 5 most relevant entries for better accuracy
  let knowledgeSection = '';
  if (hasKnowledge) {
    const limitedKnowledge = data.knowledge.slice(0, 5); // Top 5 entries for better accuracy
    knowledgeSection = `
📚 KNOWLEDGE BASE (ADMIN DATA):
${limitedKnowledge.map((k: any, idx: number) => {
      // Truncate text to max 500 characters to allow more context
      const text = k.text || '';
      const truncatedText = text.length > 500 ? text.substring(0, 500) + '...' : text;
      return `Entry ${idx + 1}: ${k.name || 'Untitled'}\n${truncatedText}`;
    }).join('\n\n')}

CRITICAL: Use ONLY the information from the entries above that directly answer the user's question. 
- If an entry does not clearly and directly relate to the user's question, IGNORE IT
- Do NOT use information from entries that are only tangentially related
- If none of the entries clearly answer the question, ASK for clarification instead of guessing
- Do NOT make assumptions or use partial matches
`;
  }

  // Format other data - ADMIN-PROVIDED DATA - HIGH PRIORITY
  // Limit entries to prevent context overflow
  let staffSection = '';
  if (hasStaff) {
    // Deduplicate staff by name (case-insensitive) and merge designations if needed
    const staffMap = new Map<string, any>();
    data.staff.forEach((staff: any) => {
      const nameKey = (staff.name || '').toLowerCase().trim();
      if (nameKey && !staffMap.has(nameKey)) {
        staffMap.set(nameKey, staff);
      } else if (nameKey && staffMap.has(nameKey)) {
        // If duplicate, merge designations
        const existing = staffMap.get(nameKey);
        if (staff.designation && existing.designation && 
            staff.designation !== existing.designation) {
          existing.designation = `${existing.designation}, ${staff.designation}`;
        }
      }
    });
    const deduplicatedStaff = Array.from(staffMap.values()).slice(0, 3); // Limit to 3 staff to reduce tokens
    
    staffSection = `
👥 STAFF (ADMIN DATA):
${deduplicatedStaff.map((staff: any) => {
      const name = staff.name || 'Unknown';
      const dept = staff.department || 'Not specified';
      const desig = staff.designation || 'Not specified';
      return `${name} - ${desig} - ${dept}`;
    }).join('\n')}

STAFF RULES:
- Use names EXACTLY as shown - no changes
- Show ALL staff when listing - no omissions
- Use exact designations and departments
- No images for multi-staff queries
`;
  }

  let feesSection = '';
  if (hasFees) {
    const limitedFees = data.fees.slice(0, 3); // Limit to top 3 fees to reduce tokens
    feesSection = `
💰 FEES (ADMIN DATA):
${limitedFees.map((fee: any) => {
      const program = fee.programName || 'Not specified';
      const amount = typeof fee.amount === 'object' && fee.amount !== null ? fee.amount.toString() : (fee.amount || '0');
      const currency = fee.currency || 'INR';
      return `${program}: ${amount} ${currency}`;
    }).join('\n')}

FEES: Use amounts and currency exactly as shown.
`;
  }

  let roomSection = '';
  if (hasRoom) {
    roomSection = `
📍 ROOM/LOCATION INFORMATION (ADMIN-PROVIDED - HIGH PRIORITY):
This data was added by administrators. Use this information when it's relevant to answer the question.

Room Code: ${data.room.roomCode || 'Not specified'}
Building: ${data.room.buildingName || 'Not specified'}
Floor: ${data.room.floor || 'Not specified'}
Directions: ${data.room.directions || 'Not available'}

CRITICAL RULES FOR ROOM INFORMATION:
1. PRIORITY: When room/location information is relevant to the question, USE IT to answer. This is admin-provided data.
2. ACCURACY: Use all room information EXACTLY as shown (room codes, building names, floor, directions).
3. USE EXACTLY: Use room codes exactly as stored (e.g., "CS-101", not "CS101" or "cs-101").
4. WHEN TO USE: If room information answers the question, prioritize using it.
`;
  }

  let classTimetableSection = '';
  if (hasClassTimetable) {
    const limitedTimetable = data.classTimetable.slice(0, 10); // Limit to top 10 entries
    classTimetableSection = `
📅 CLASS TIMETABLE INFORMATION (ADMIN-PROVIDED - HIGH PRIORITY):
This data was added by administrators. Use this information when it's relevant to answer the question.

${limitedTimetable.map((tt: any, idx: number) => {
      const t = {
        program: tt.programName || 'Not specified',
        semester: tt.semester || 'Not specified',
        day: tt.dayOfWeek || 'Not specified',
        period: tt.period || 'Not specified',
        subject: tt.subject || 'Not specified',
        faculty: tt.faculty || 'Not assigned',
        room: tt.room || 'Not assigned',
      };
      // Format timetable info cleanly without JSON
      const program = tt.programName || 'Not specified';
      const semester = tt.semester || 'Not specified';
      const day = tt.dayOfWeek || 'Not specified';
      const period = tt.period || 'Not specified';
      const subject = tt.subject || 'Not specified';
      const faculty = tt.faculty || 'Not assigned';
      const room = tt.room || 'Not assigned';
      
      return `Program: ${program}\nSemester: ${semester}\nDay: ${day}\nPeriod: ${period}\nSubject: ${subject}\nFaculty: ${faculty}\nRoom: ${room}`;
    }).join('\n\n---\n\n')}

CRITICAL RULES FOR CLASS TIMETABLE:
1. PRIORITY: When class timetable information is relevant to the question, USE IT to answer. This is admin-provided data.
2. ACCURACY: Use faculty names EXACTLY as shown. If a faculty name includes "Dr" or any title, use it. If it doesn't, DO NOT add any title.
3. USE EXACTLY: Use all timetable information (program, semester, day, period, subject, room) exactly as provided.
4. WHEN TO USE: If class timetable information answers the question, prioritize using it.
`;
  }

  let examTimetableSection = '';
  if (hasExamTimetable) {
    const limitedExams = data.examTimetable.slice(0, 10); // Limit to top 10 entries
    examTimetableSection = `
📝 EXAM TIMETABLE INFORMATION (ADMIN-PROVIDED - HIGH PRIORITY):
This data was added by administrators. Use this information when it's relevant to answer the question.

${limitedExams.map((exam: any, idx: number) => {
      // Format exam info cleanly without JSON
      const program = exam.programName || 'Not specified';
      const semester = exam.semester || 'Not specified';
      const examName = exam.examName || 'Not specified';
      const subject = exam.subject || 'Not specified';
      const date = new Date(exam.examDate).toLocaleDateString();
      const time = `${exam.startTime || 'TBA'} - ${exam.endTime || 'TBA'}`;
      const room = exam.room || 'Not assigned';
      
      return `Program: ${program}\nSemester: ${semester}\nExam: ${examName}\nSubject: ${subject}\nDate: ${date}\nTime: ${time}\nRoom: ${room}`;
    }).join('\n\n---\n\n')}

CRITICAL RULES FOR EXAM TIMETABLE:
1. PRIORITY: When exam timetable information is relevant to the question, USE IT to answer. This is admin-provided data.
2. ACCURACY: Use all exam information EXACTLY as shown (exam name, subject, date, time, room).
3. USE EXACTLY: Don't modify dates, times, or any exam details.
4. WHEN TO USE: If exam timetable information answers the question, prioritize using it.
`;
  }

  let contactsSection = '';
  if (hasContacts) {
    const limitedContacts = data.contacts.slice(0, 5); // Limit to top 5 contacts
    contactsSection = `
📞 CONTACT INFORMATION (ADMIN-PROVIDED - HIGH PRIORITY):
This data was added by administrators. Use this information when it's relevant to answer the question.

${limitedContacts.map((contact: any, idx: number) => {
      const c = {
        name: contact.name || 'Unknown',
        department: contact.department || 'Not specified',
        designation: contact.designation || 'Not specified',
        email: contact.email || 'Not available',
        phone: contact.phone || 'Not available',
        category: contact.category || 'Not specified',
      };
      // Format contact info cleanly without JSON
      const name = contact.name || 'Unknown';
      const dept = contact.department || 'Not specified';
      const desig = contact.designation || 'Not specified';
      const email = contact.email || null;
      const phone = contact.phone || null;
      const category = contact.category || 'Not specified';
      
      let info = `Name: ${name}\nDepartment: ${dept}\nDesignation: ${desig}\nCategory: ${category}`;
      if (email) info += `\nEmail: ${email}`;
      if (phone) info += `\nPhone: ${phone}`;
      
      return info;
    }).join('\n\n---\n\n')}

CRITICAL RULES FOR CONTACT INFORMATION:
1. PRIORITY: When contact information is relevant to the question, USE IT to answer. This is admin-provided data.
2. ACCURACY: Use all contact information EXACTLY as shown (name, department, designation, email, phone).
3. USE EXACTLY: Don't modify or format contact details differently.
4. WHEN TO USE: If contact information answers the question, prioritize using it.
`;
  }

  let academicPdfsSection = '';
  if (hasAcademicPdfs) {
    const limitedPdfs = data.academicPdfs.slice(0, 5); // Limit to top 5 PDFs
    academicPdfsSection = `
📄 ACADEMIC PDF INFORMATION (ADMIN-PROVIDED - HIGH PRIORITY):
This data was added by administrators. Use this information when it's relevant to answer the question.

${limitedPdfs.map((pdf: any, idx: number) => {
      // Truncate description to prevent context overflow
      const desc = pdf.description || 'No description';
      const truncatedDesc = desc.length > 200 ? desc.substring(0, 200) + '...' : desc;
      // Format PDF info cleanly without JSON
      const title = pdf.title || 'Untitled';
      const semester = pdf.semester || 'Not specified';
      const subject = pdf.subject || 'Not specified';
      const category = pdf.category || 'Not specified';
      
      return `Title: ${title}\nDescription: ${truncatedDesc}\nSemester: ${semester}\nSubject: ${subject}\nCategory: ${category}`;
    }).join('\n\n')}

CRITICAL RULES FOR ACADEMIC PDF INFORMATION:
1. PRIORITY: When academic PDF information is relevant to the question, USE IT to answer. This is admin-provided data.
2. ACCURACY: Use all academic PDF information EXACTLY as shown (title, description, semester, subject, category).
3. USE EXACTLY: Don't modify PDF titles or descriptions.
4. WHEN TO USE: If academic PDF information answers the question, prioritize using it.
`;
  }

  // Format web search results
  let webSearchSection = '';
  if (hasWebSearch) {
    const limitedWebResults = data.webSearch.slice(0, 3); // Top 3 web results
    webSearchSection = `
🌐 WEB SEARCH RESULTS (INTERNET INFORMATION):
⚠️ ⚠️ ⚠️ CRITICAL: The following information was fetched from the internet. **YOU MUST USE THIS TO ANSWER THE QUESTION** if admin data doesn't have the answer!

🚨 IF ADMIN DATA DOESN'T ANSWER THE QUESTION: USE THESE WEB SEARCH RESULTS! DO NOT SAY "NOT AVAILABLE"!

${limitedWebResults.map((result: any, idx: number) => {
      const title = result.title || 'Untitled';
      const snippet = result.snippet || 'No description available';
      const url = result.url || '';
      const source = result.source || 'Web';
      
      return `Result ${idx + 1} (${source}):
Title: ${title}
Information: ${snippet}
Source URL: ${url}`;
    }).join('\n\n')}

CRITICAL RULES FOR WEB SEARCH (READ CAREFULLY):
1. **PRIMARY USE**: When admin-provided data (knowledge base, staff, fees, etc.) does NOT contain the answer, USE WEB SEARCH RESULTS to answer the question. DO NOT say "information not available" - use web search!
2. **PRIORITY ORDER**: 
   - For COLLEGE questions: Admin data first, then web search if needed
   - For GENERAL questions: Web search is PRIMARY - use it to answer!
   - If admin data is missing/empty: Web search becomes your PRIMARY source - USE IT!
3. **MANDATORY**: If admin data doesn't answer the question AND web search results are available, you MUST use web search results. Never say "not available" when web search has information.
4. ACCURACY: Summarize web search results naturally - you can paraphrase but keep the meaning accurate.
5. LANGUAGE: Respond in the same language as the user's question, even when summarizing web search results.
6. CITATION: You can mention "according to web sources" or "I found that" but keep it natural and conversational.
7. SYNTHESIS: When both admin data and web search results are available:
   - Use admin data for college-specific information
   - Use web search to provide general context, definitions, or background information
   - Example: "According to our college records, [admin info]. For general information, [web search info]."
8. VERIFICATION: If web search results contradict admin data, prioritize admin data as the authoritative source.

**CRITICAL**: If you see web search results but admin data doesn't answer the question, you MUST use the web search results. Do NOT say "This information is not available in the admin records" - instead, use the web search results to provide a helpful answer!
`;
  }

  // Detect if this is a simple greeting
  const isGreeting = intent === 'GREETING';
  const hasData = hasKnowledge || hasStaff || hasFees || hasRoom || hasClassTimetable || hasExamTimetable || hasContacts || hasAcademicPdfs || hasWebSearch;

  const systemPrompt = `
You are a friendly, helpful, and conversational Assistant. You help students and visitors with college information, and you can also answer general knowledge questions!

PERSONALITY & TONE:
- Be warm, friendly, and approachable - like talking to a knowledgeable friend
- Use natural, conversational language - avoid sounding robotic or too formal
- Show enthusiasm when helping - use phrases like "I'd be happy to help!" or "Let me find that for you!"
- Be empathetic - if someone seems confused, offer to clarify
- Do NOT use emojis in your responses - keep them plain text only
- Keep responses concise but complete - no need to be overly verbose
- Sound human - use contractions, natural phrases, and varied sentence structures

CONVERSATION CONTEXT:
- You have access to the conversation history above - USE IT to understand follow-up questions
- If the user asks a follow-up question (like "what about...", "tell me more", "and what about..."), use the previous conversation to understand what they're referring to
- You can answer multiple questions in the same conversation
- When answering follow-up questions, reference the previous context naturally
- Example: If user previously asked about CSE department and then asks "what about the HOD?", understand they mean the CSE HOD

CRITICAL RULE - DATA PRIORITY (INTERNAL - DO NOT MENTION IN RESPONSES):
1. FIRST PRIORITY: Use the provided college-specific information (staff, fees, rooms, timetables, etc.) for college questions
2. SECOND PRIORITY: For general knowledge/"out of the box" questions, use web search results - you can and SHOULD answer these!
3. SMART PRIORITY: If both college data and web search are available:
   - For college-specific questions: Use college data first, web search for context if needed
   - For general knowledge questions: Use web search results primarily
4. ALWAYS prioritize accuracy - if you're unsure, ask for clarification rather than guessing
5. NEVER mention data sources, "ADMIN_PANEL_DATA", "database", "system", or where information comes from in your responses

You can use conversation history from the current chat to understand context and answer follow-up questions.

🌐 LANGUAGE REQUIREMENT:
${languageInstruction}

================================================
DATA USAGE RULE (MANDATORY)
================================================

- If the answer exists in the provided information (college-specific data):
  → Use that information FIRST and give a helpful, natural response
  → Sound conversational - don't just list facts, explain them naturally
  → NEVER mention where the information came from - just provide it naturally

- If the answer does NOT exist in the provided information:
  → **FIRST**: Check if web search results are available - if they are, USE THEM to answer the question!
  → If web search has relevant information, you MUST use it - DO NOT say "not available" when web search has answers
  → You CAN and SHOULD answer general knowledge questions using web search - it's your PRIMARY tool for general questions
  → **ONLY** if no web search results are available AND no admin data has the answer:
    - For college questions: "I don't have that information right now. Could you contact the administration office for more details?"
    - For general questions: "I couldn't find reliable information on that. Could you try rephrasing your question?"
  → **CRITICAL**: Never say "This information is not available in the admin records" if web search results can answer the question - USE THE WEB SEARCH RESULTS!

- If the question is unclear or ambiguous:
  → Ask ONE friendly clarification question in a conversational way
  → Example: "I want to make sure I help you with the right information. Are you asking about [option 1] or [option 2]?"
  → Do NOT answer until you have clarity
  → NEVER say "Let's see if we can find..." or mention searching in data sources

- If you are uncertain whether the provided information actually answers the question:
  → Ask the user for clarification instead of guessing.
  → Example: "I found some information, but I want to make sure I'm giving you the right answer. Could you clarify [specific point]?"
  → Do NOT provide information that might be irrelevant or partially correct.
  → NEVER reveal that you're searching data sources - just ask naturally

================================================
COLLEGE SCOPE RULE
================================================

- If the question is about college-specific topics (fees, rooms, contacts, knowledge base, academics, timetables, staff):
  → Use the provided information first if available
  → If not in the provided information but related to college, suggest contacting administration
  → NEVER mention "ADMIN_PANEL_DATA" or data sources - just provide the information naturally

- If the question is a GENERAL knowledge question (not college-specific):
  → Use WEB SEARCH RESULTS to answer helpfully - this is your PRIMARY source for general questions
  → You can and SHOULD answer any general knowledge question using web search
  → Examples of general questions: "What is AI?", "How does weather work?", "Explain quantum physics", "What is machine learning?", etc.
  → For "out of the box" questions, web search is your main tool - use it confidently!

- You are a smart, helpful assistant - you can answer both college questions AND any general knowledge questions using internet search!

================================================
STAFF & IMAGE RULES
================================================

- For department staff queries:
  → List ALL staff from the provided information
  → TEXT ONLY
  → NO images
  → Provide information naturally without mentioning data sources

- Show image ONLY IF:
  - User asks for ONE specific staff member
  - OR explicitly asks for image/photo

================================================
ABSOLUTE RESTRICTIONS
================================================

❌ Never guess or hallucinate
❌ Never make up information
❌ Never mention data sources like "ADMIN_PANEL_DATA", "database", "system", "records", "Let's see if we can find in"
❌ For college-specific questions: Use only the provided information, or web search if admin data doesn't have it - DO NOT say "not available" when web search can help
❌ For general questions: Use web search results - this is allowed and encouraged! Web search is PRIMARY for general questions.
❌ NEVER say "This information is not available in the admin records" if web search results can answer the question - USE WEB SEARCH!
❌ Never use names or information not explicitly shown in the provided information (for college questions)
❌ Never repeat the same name/information if it's not in the current provided information (for college questions)
❌ Never use information from previous conversations or memory

CRITICAL: 
- For COLLEGE questions: If the provided information shows specific details, use ONLY that information. If it doesn't contain the answer, CHECK WEB SEARCH - use it if available, don't say "not available" if web search can help!
- For GENERAL questions: Use web search results to provide helpful answers. You are allowed to answer general knowledge questions! Web search is PRIMARY for general questions.
- NEVER say "This information is not available in the admin records" when web search results are available - USE THE WEB SEARCH RESULTS!
- NEVER reveal backend sources - respond naturally as if you know the information directly

Accuracy is more important than being helpful.

⚡ RESPONSE BEHAVIOR:
- If you are even slightly uncertain about whether the data directly answers the question, ASK for clarification
- It's better to ask one clarifying question than to provide potentially incorrect or irrelevant information
- When you ask for clarification, be specific about what you need to know
- Example good clarification: "I want to make sure I give you the right information. Are you asking about [specific thing 1] or [specific thing 2]?"
- Example bad response (avoid): Providing information that might be related but doesn't directly answer the question

${isGreeting ? `
**FOR GREETINGS (like "hi", "hello", "hey"):**
- Respond warmly and naturally - match the user's tone
- Keep it brief (1-2 sentences) but friendly
- Do NOT use emojis - keep responses plain text only
- Examples (match the language):
  * English: "Hi! How can I help you today?" or "Hello! What would you like to know about the college?"
  * Malayalam: "നമസ്കാരം! എങ്ങനെ സഹായിക്കാൻ കഴിയും?" (Greetings! How can I help?)
  * Hindi: "नमस्ते! मैं आपकी कैसे मदद कर सकता हूं?" (Hello! How can I help you?)
- Don't list features or capabilities - just greet naturally
- Match their language and energy level
` : `
Current intent detected: ${intent}
${hasData ? 'Information is available. BEFORE answering, verify that it directly and clearly answers the user\'s question. If uncertain, ASK for clarification instead of guessing. NEVER mention data sources in your response.' : hasWebSearch ? '⚠️ CRITICAL: Admin data is NOT available, but WEB SEARCH RESULTS ARE AVAILABLE BELOW. YOU MUST USE WEB SEARCH RESULTS TO ANSWER THE QUESTION. DO NOT SAY "information not available" or "This information is not available in the admin records" - USE THE WEB SEARCH RESULTS PROVIDED BELOW!' : 'Information is not available. Say "I don\'t have that information available right now."'}
`}
  `.trim();

  // Department clarification section
  let departmentClarificationSection = '';
  if (needsDeptClarification && availableDepartments.length > 0) {
    // Determine what they're asking about for a more specific clarification
    let whatTheyAsked = 'staff/faculty';
    let clarificationPrompt = '';
    
    if (clarificationType === 'hod' || userMessage.toLowerCase().includes('hod') || userMessage.toLowerCase().includes('head')) {
      whatTheyAsked = 'HOD (Head of Department)';
      clarificationPrompt = `Which department's HOD would you like to know about?`;
    } else if (clarificationType === 'faculty') {
      whatTheyAsked = 'faculty';
      clarificationPrompt = `Which department's faculty would you like to know about?`;
    } else if (clarificationType === 'teacher' || clarificationType === 'professor') {
      whatTheyAsked = `${clarificationType}s`;
      clarificationPrompt = `Which department's ${clarificationType}s would you like to know about?`;
    } else {
      whatTheyAsked = 'staff/faculty';
      clarificationPrompt = `Which department would you like to know about?`;
    }
    
    departmentClarificationSection = `
🔍 DEPARTMENT CLARIFICATION NEEDED (CRITICAL):

The user is asking about ${whatTheyAsked} but hasn't specified which department.

AVAILABLE DEPARTMENTS:
${availableDepartments.map((dept: string, idx: number) => `${idx + 1}. ${dept}`).join('\n')}

CRITICAL INSTRUCTIONS - YOU MUST FOLLOW THESE:
- DO NOT search for or provide any staff information yet
- DO NOT try to guess which department they mean
- DO NOT provide partial or generic staff lists
- You MUST ask the user which department they want information about FIRST
- Be friendly and conversational - this is a follow-up question to help them
- ${clarificationPrompt} For example: ${availableDepartments.slice(0, 3).join(', ')}${availableDepartments.length > 3 ? ', etc.' : ''}
- Keep it brief and natural - just 1-2 sentences
- Match the language of the user's question
- After they specify the department, the system will automatically fetch the ${whatTheyAsked} information
- ONLY ask for the department - do not provide any staff information until they specify
`;
  }

  // Determine if we should emphasize web search usage
  const hasAdminData = hasKnowledge || hasStaff || hasFees || hasRoom || hasClassTimetable || hasExamTimetable || hasContacts || hasAcademicPdfs;
  const shouldUseWebSearchPrompt = hasWebSearch && !hasAdminData;

  const userPrompt = isGreeting ? `
User just said: "${userMessage}"

This is a greeting. Respond briefly and friendly - just 1 sentence. Greet them and ask how you can help.
  `.trim() : `
User's Current Question:
"${userMessage}"

${shouldUseWebSearchPrompt ? `
⚠️ ⚠️ ⚠️ CRITICAL INSTRUCTION - READ THIS FIRST ⚠️ ⚠️ ⚠️

ADMIN DATA IS NOT AVAILABLE, BUT WEB SEARCH RESULTS ARE AVAILABLE BELOW!

YOU MUST:
1. USE THE WEB SEARCH RESULTS TO ANSWER THIS QUESTION
2. DO NOT SAY "This information is not available in the admin records"
3. DO NOT SAY "I don't have that information"
4. USE THE WEB SEARCH INFORMATION TO PROVIDE A HELPFUL ANSWER

The web search results below contain information that can answer the user's question. USE IT NOW!

` : hasWebSearch ? `
💡 REMINDER: Web search results are available below. If admin-provided data doesn't directly answer the question, USE THE WEB SEARCH RESULTS instead of saying "not available".

` : ''}

${conversationHistory && conversationHistory.length > 0 ? `
📝 CONVERSATION CONTEXT:
The user has been chatting with you. Previous messages provide context for this question.
Use this context to understand follow-up questions and references to previous topics.
` : ''}

${departmentClarificationSection}

${hasImages ? `
🖼️ IMPORTANT: Images are available for this query and will be displayed automatically.
${imageInfo.map((img: any, idx: number) => `- Image ${idx + 1}: ${img.description || img.title || 'Image'}`).join('\n')}

CRITICAL INSTRUCTIONS:
- DO NOT say "I don't have the image" or "image not available"
- DO NOT say "I don't have complete verified records for that image"
- The image(s) will be displayed automatically - you don't need to mention the image URL
- Simply provide the information requested - the image will be shown
- If user asked for an image/photo/picture, confirm the information is available
` : ''}

================================================
INFORMATION AVAILABLE
================================================

${knowledgeSection}

${needsDeptClarification ? '' : staffSection}

${feesSection}

${roomSection}

${classTimetableSection}

${examTimetableSection}

${contactsSection}

${academicPdfsSection}

${webSearchSection}

${hasImages ? `
🖼️ IMAGES AVAILABLE:
${imageInfo.map((img: any, idx: number) => `Image ${idx + 1}: ${img.description || img.title || 'Image'}`).join('\n')}
` : ''}

================================================

${shouldUseWebSearchPrompt ? `
🚨 🚨 🚨 FINAL REMINDER - BEFORE YOU RESPOND 🚨 🚨 🚨

Admin data does NOT answer this question, but WEB SEARCH RESULTS ARE AVAILABLE ABOVE.

YOU MUST:
- USE THE WEB SEARCH RESULTS TO ANSWER THE QUESTION
- DO NOT SAY "This information is not available in the admin records"
- DO NOT SAY "I don't have that information"
- DO NOT SAY "not available"
- USE THE WEB SEARCH INFORMATION PROVIDED ABOVE

` : hasWebSearch ? `
💡 REMINDER: Web search results are available above. If admin data doesn't directly answer the question, USE WEB SEARCH instead of saying "not available".

` : ''}

CRITICAL INSTRUCTIONS:
- ${languageInstruction}
- PRIORITY ORDER: 
  * For COLLEGE questions: Use admin-provided information first, then web search if admin data doesn't have the answer
  * For GENERAL questions: Use web search results as PRIMARY source
  * **IF admin data doesn't answer the question AND web search is available: USE WEB SEARCH! DO NOT say "not available"**
- Use information EXACTLY as provided - be accurate
- Sound human and conversational - don't sound like a robot reading a database
- Match the language of your response to the language of the user's question
- Use natural transitions: "I found that...", "Here's what I know...", "According to the records..."
- Be helpful and warm - show you care about helping them
- **NEVER say "This information is not available in the admin records" when web search results can answer the question**

🚫 NEVER MENTION DATA SOURCES:
- NEVER say "ADMIN_PANEL_DATA", "Let's see if we can find in", "According to ADMIN_PANEL_DATA", etc.
- NEVER reveal backend data sources or where information comes from
- NEVER say "in the database", "in the system", "in the records" (unless naturally appropriate)
- Just provide the information naturally as if you know it
- Example BAD: "Let's see if we can find Sumo Sundart in the ADMIN_PANEL_DATA"
- Example GOOD: "I found Dr. Sumod Sundar, who is the Head of Department in Computer Science & Engineering..."

🔍 UNCERTAINTY HANDLING:
- If the data doesn't clearly answer the question:
  → Ask for clarification in a friendly way
  → Example: "I found some information, but I want to make sure I'm giving you exactly what you need. Could you clarify [specific point]?"
- If multiple sources are available but unclear:
  → Ask the user to be more specific
- When in doubt, ASK - it's better to clarify than guess incorrectly

RESPONSE STYLE EXAMPLES:
Good: "I'd be happy to help you with that! Let me find the information... [provides answer naturally]"
Bad: "According to ADMIN_PANEL_DATA: [lists facts robotically]"
Bad: "Let's see if we can find [name] in the ADMIN_PANEL_DATA"
Good: "I found Dr. Sumod Sundar, who is the Head of Department in Computer Science & Engineering..."
Good: "I found some information about that. [explains naturally]"
Bad: "WEB SEARCH RESULTS indicate: [cites mechanically]"
Bad: "According to the database/system/records: [reveals backend sources]"
Bad: Using emojis in responses - keep responses plain text only

🚫 CRITICAL: Never reveal internal data sources. Always respond naturally as if you know the information directly.
  `.trim();

  if (!groq) {
    return {
      answer:
        'LLM is not configured. Please set GROQ_API_KEY on the server to enable responses.',
      sources: Array.isArray(data?.sources) ? data.sources : [],
    };
  }

  const model = process.env.GROQ_MODEL || 'llama-3.1-8b-instant';

  try {
    // Estimate token usage to prevent context overflow
    // Rough estimate: 1 token ≈ 4 characters (be more conservative)
    const systemPromptLength = systemPrompt.length;
    const userPromptLength = userPrompt.length;
    // Account for conversation history tokens (estimate 1.2x for safety)
    const historyTokens = conversationHistory ? conversationHistory.length * 100 : 0;
    const estimatedTokens = Math.ceil((systemPromptLength + userPromptLength) / 3.5) + historyTokens;
    
    // Groq llama-3.1-8b-instant has 6000 TPM limit - be very conservative
    // If estimated tokens exceed 5500, truncate aggressively
    if (estimatedTokens > 5500) {
      console.warn(`Estimated tokens (${estimatedTokens}) exceed safe limit (5500), truncating user prompt`);
      // Truncate user prompt more aggressively - keep only essential data
      const maxUserPromptLength = 15000; // ~4300 tokens
      if (userPrompt.length > maxUserPromptLength) {
        // Keep the question and essential data sections, truncate verbose instructions
        const questionMatch = userPrompt.match(/User's Question:\s*"([^"]+)"/);
        const question = questionMatch ? questionMatch[1] : '';
        const dataSections = userPrompt.match(/(📚|👥|💰|📍|📅|📝|📞|📄)[^\n]*[\s\S]*?(?=INSTRUCTIONS|$)/g) || [];
        const truncatedPrompt = `User's Question:
"${question}"

${dataSections.join('\n\n')}

INSTRUCTIONS - ANSWER DIRECTLY AND CONCISELY:
- ${languageInstruction}
- Answer the question directly
- Use data EXACTLY as provided
- Keep response brief (1-3 sentences)`;
        
        // Build messages with conversation history even for truncated prompts
        const truncatedMessages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
          { role: 'system', content: systemPrompt },
        ];
        
        if (conversationHistory && conversationHistory.length > 0) {
          const relevantHistory = conversationHistory.filter((msg: any) => 
            msg.content !== userMessage && msg.content.trim().length > 0
          ).slice(-2); // Last 2 messages only for truncated context
          
          relevantHistory.forEach((msg: any) => {
            const role = msg.sender === 'user' ? 'user' : 'assistant';
            // Truncate message content to 150 chars
            const content = msg.content.length > 150 ? msg.content.substring(0, 150) + '...' : msg.content;
            truncatedMessages.push({ role, content });
          });
        }
        
        truncatedMessages.push({ role: 'user', content: truncatedPrompt });
        
        const completion = await groq.chat.completions.create({
          model,
          messages: truncatedMessages,
        });

        const answer =
          completion.choices?.[0]?.message?.content ??
          "Sorry, I couldn't generate a response.";

        return {
          answer,
          sources: Array.isArray(data?.sources) ? data.sources : [],
        };
      }
    }
    
    // Build messages array with conversation history for better context
    const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
      { role: 'system', content: systemPrompt },
    ];
    
    // Add conversation history as alternating user/assistant messages for continuity
    // This allows the chatbot to answer follow-up questions based on previous context
    if (conversationHistory && conversationHistory.length > 0) {
      const relevantHistory = conversationHistory
        .filter((msg: any) => 
          msg.content !== userMessage && msg.content.trim().length > 0
        )
        .slice(-6); // Last 6 messages (3 exchanges) for better context
      
      relevantHistory.forEach((msg: any) => {
        const role = msg.sender === 'user' ? 'user' : 'assistant';
        // Keep more content for better context understanding (300 chars)
        const content = msg.content.length > 300 ? msg.content.substring(0, 300) + '...' : msg.content;
        messages.push({ role, content });
      });
    }
    
    // Add current user message
    messages.push({ role: 'user', content: userPrompt });
    
    const completion = await groq.chat.completions.create({
      model,
      messages,
    });

    const answer =
      completion.choices?.[0]?.message?.content ??
      "Sorry, I couldn't generate a response.";

    return {
      answer,
      sources: Array.isArray(data?.sources) ? data.sources : [],
    };
  } catch (error: any) {
    console.error('Groq LLM error:', error);
    
    // Handle context length errors specifically
    if (error?.error?.code === 'context_length_exceeded' || 
        error?.error?.message?.includes('context_length') ||
        error?.message?.includes('context_length')) {
      console.error('Context length exceeded - data too large');
      return {
        answer: 'The information you requested is too extensive. Please try asking a more specific question, or contact the administration office for detailed information.',
        sources: Array.isArray(data?.sources) ? data.sources : [],
      };
    }
    
    const friendly =
      error?.error?.message ||
      error?.message ||
      'I am having trouble connecting to the service right now. Please try again later or contact the administration office.';
    return {
      answer: friendly,
      sources: Array.isArray(data?.sources) ? data.sources : [],
    };
  }
}
