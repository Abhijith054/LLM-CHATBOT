import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { detectIntent, getStaffInfo, getFeeInfo, getRoomDirections, getClassTimetable, getExamTimetable, getContactInfo, getAcademicPdfInfo, needsDepartmentClarification, getAvailableDepartments, getClarificationType } from '@/lib/chatHelpers';
import { searchKnowledge } from '@/lib/knowledge';
import { callGroqLLM } from '@/lib/groqLlmService';
import { detectLanguage } from '@/lib/languageDetection';
import { searchWeb, shouldUseWebSearch, getOptimizedWebSearchQuery } from '@/lib/webSearch';

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { message, conversationId, clientUserId } = body;

    if (!message || typeof message !== 'string') {
      return NextResponse.json(
        { error: 'Message is required' },
        { status: 400 }
      );
    }

    if (!clientUserId) {
      return NextResponse.json(
        { error: 'Client user ID is required' },
        { status: 400 }
      );
    }

    // Detect language
    const detectedLanguage = detectLanguage(message);

    // Get or create conversation and fetch previous messages for context
    let conversation;
    let previousMessages: any[] = [];
    
    if (conversationId) {
      conversation = await prisma.conversation.findUnique({
        where: { id: conversationId },
      });
      
      // Verify the conversation belongs to this client user
      if (conversation && conversation.clientUserId !== clientUserId) {
        return NextResponse.json(
          { error: 'Unauthorized: Conversation does not belong to this user' },
          { status: 403 }
        );
      }
      
      // Get previous messages for context (last 10 messages)
      if (conversation) {
        previousMessages = await prisma.message.findMany({
          where: { conversationId: conversation.id },
          orderBy: { createdAt: 'desc' },
          take: 10, // Last 10 messages for context
        });
        // Reverse to get chronological order
        previousMessages = previousMessages.reverse();
      }
    }

    if (!conversation) {
      // Create new conversation with title from first message, associated with client user
      const title = message.length > 50 ? message.substring(0, 50) + '...' : message;
      conversation = await prisma.conversation.create({
        data: { 
          title,
          clientUserId: clientUserId,
        },
      });
    }

    // Enhance message with conversation context for better intent detection and follow-up question handling
    // If previous messages exist, they might provide context for follow-up questions
    let enhancedMessage = message;
    if (previousMessages && previousMessages.length > 0) {
      // Get last 4 messages (2 exchanges) for better context
      const recentMessages = previousMessages.slice(-4).map((m: any) => m.content).join(' ');
      
      // Check if this is a follow-up question or needs context
      const messageLower = message.toLowerCase().trim();
      const isFollowUp = message.length < 40 || 
                        /^(yes|no|that|this|it|them|they|those|these|more|again|also|and|what about|how about|tell me more|what else|and what|also what|can you tell|what's|who's|where's|when's|how's|why's|explain|describe)$/i.test(messageLower) ||
                        messageLower.match(/^(tell|show|give|find|get|search|what|who|where|when|how|why|which|explain|describe)\s+(more|else|about|is|are|was|were)/i) ||
                        // Questions that might reference previous context
                        /^(his|her|their|its|this|that|those|these)\s/i.test(messageLower);
      
      // Always include context for better understanding, but prioritize for follow-ups
      if (isFollowUp) {
        enhancedMessage = `${recentMessages} ${message}`;
      } else if (message.length < 50) {
        // For short messages, include some context
        enhancedMessage = `${recentMessages.slice(-100)} ${message}`;
      }
    }
    
    // Detect intent with enhanced message for better context understanding
    const intent = detectIntent(enhancedMessage);
    const isSimpleGreeting = intent === 'GREETING';
    
    // Check if department clarification is needed for staff queries BEFORE searching
    const needsDeptClarification = !isSimpleGreeting && 
                                   intent === 'STAFF_INFO' && 
                                   needsDepartmentClarification(message, previousMessages);
    
    // Query database - EQUAL PRIORITY: Search ALL sources for EVERY query
    const data: any = {};
    let knowledge: any[] = [];
    
    // For simple greetings, skip all data fetching - just respond naturally
    if (!isSimpleGreeting) {
      // CRITICAL: Search ALL data sources in parallel for EVERY query
      // This ensures equal priority - the LLM will choose the most relevant source(s)
      const searchPromises: Promise<any>[] = [];
      
      // 1. Search knowledge base - Only include if relevant results found
      // This is admin-provided content and should be prioritized
      // Limit to 5 entries for better accuracy
      searchPromises.push(
        searchKnowledge(message, 5).then(k => {
          knowledge = k;
          // Only include knowledge base results if relevant entries are found
          // Additional filtering: check if knowledge matches the detected intent
          if (k.length > 0) {
            // Filter knowledge entries by intent relevance to prevent irrelevant results
            const intentLower = intent.toLowerCase();
            const filteredKnowledge = k.filter((entry: any) => {
              const entryText = ((entry.text || '') + ' ' + (entry.name || '') + ' ' + (entry.type || '')).toLowerCase();
              
              // If intent is specific, ensure knowledge relates to it
              if (intentLower === 'fees_info' && !entryText.match(/\b(fee|fees|payment|tuition|cost|price|charge)\b/)) {
                return false; // Filter out non-fee related entries for fee queries
              }
              if (intentLower === 'staff_info' && !entryText.match(/\b(staff|faculty|teacher|professor|hod|head|department)\b/)) {
                return false; // Filter out non-staff related entries for staff queries
              }
              if (intentLower === 'directions' && !entryText.match(/\b(room|location|where|building|floor|directions|address)\b/)) {
                return false; // Filter out non-location entries for location queries
              }
              if (intentLower === 'admission_info' && !entryText.match(/\b(admission|admit|enroll|application|apply)\b/)) {
                return false; // Filter out non-admission entries for admission queries
              }
              
              return true; // Include if intent is general or entry matches intent
            });
            
            if (filteredKnowledge.length > 0) {
              data.knowledge = filteredKnowledge.slice(0, 5); // Top 5 most relevant entries
              console.log(`Found ${filteredKnowledge.length} relevant knowledge base entries for query: "${message}" (intent: ${intent})`);
            } else {
              console.log(`No knowledge base entries matched the intent (${intent}) for query: "${message}"`);
              knowledge = [];
            }
          } else {
            console.log(`No relevant knowledge base entries found for query: "${message}"`);
          }
        }).catch(err => {
          console.error('Knowledge search error:', err);
          knowledge = [];
        })
      );
      
      // 2. Search ALL other ADMIN-PROVIDED sources in parallel - HIGH PRIORITY
      // Staff information (admin-provided) - ONLY search if department is mentioned or clarification not needed
      // If department clarification is needed, skip staff search and ask for department first
      if (!needsDeptClarification) {
        searchPromises.push(
          getStaffInfo(message, previousMessages).then(staff => {
            if (staff && staff.length > 0) {
              data.staff = staff;
              console.log(`Found ${staff.length} admin-provided staff entries for query: "${message}"`);
            }
          })
        );
      } else {
        console.log(`Department clarification needed for staff query: "${message}" - skipping staff search`);
      }
      
      // Fee information (admin-provided)
      searchPromises.push(
        getFeeInfo(message).then(fees => {
          if (fees && fees.length > 0) {
            data.fees = fees;
            console.log(`Found ${fees.length} admin-provided fee entries for query: "${message}"`);
          }
        })
      );
      
      // Room/location information (admin-provided)
      searchPromises.push(
        getRoomDirections(message).then(room => {
          if (room) {
            data.room = room;
            console.log(`Found admin-provided room information for query: "${message}"`);
          }
        })
      );
      
      // Class timetable information (admin-provided)
      searchPromises.push(
        getClassTimetable(message).then(timetable => {
          if (timetable && timetable.length > 0) {
            data.classTimetable = timetable;
            console.log(`Found ${timetable.length} admin-provided class timetable entries for query: "${message}"`);
          }
        })
      );
      
      // Exam timetable information (admin-provided)
      searchPromises.push(
        getExamTimetable(message).then(exams => {
          if (exams && exams.length > 0) {
            data.examTimetable = exams;
            console.log(`Found ${exams.length} admin-provided exam timetable entries for query: "${message}"`);
          }
        })
      );
      
      // Contact information (admin-provided) - HIGH PRIORITY
      searchPromises.push(
        getContactInfo(message).then(contacts => {
          if (contacts && contacts.length > 0) {
            data.contacts = contacts;
            console.log(`Found ${contacts.length} admin-provided contact entries for query: "${message}"`);
          }
        })
      );
      
      // Academic PDF information (admin-provided) - HIGH PRIORITY
      searchPromises.push(
        getAcademicPdfInfo(message).then(pdfs => {
          if (pdfs && pdfs.length > 0) {
            data.academicPdfs = pdfs;
            console.log(`Found ${pdfs.length} admin-provided academic PDF entries for query: "${message}"`);
          }
        })
      );
      
      // Perform web search IN PARALLEL with admin data search for smarter, faster responses
      // Check if query is college-specific to decide on web search
      // Note: We check admin data availability later, but web search should be aggressive for general questions
      const messageLower = message.toLowerCase();
      const isCollegeSpecific = /college|campus|university|pce|pcet|polytechnic|fee|fees|staff|faculty|room|timetable|exam|department|dept|hod|cse|mechanical|electrical|admission|enroll|semester|subject|program/i.test(messageLower);
      
      // For non-college questions (out of the box), ALWAYS search
      // For college questions, check if we have admin data after promises resolve
      const shouldSearchForGeneral = !isCollegeSpecific && messageLower.trim().length > 2;
      
      // Perform web search IN PARALLEL with admin data search
      // Use enhanced message (with context) for better search results
      // Always search for general questions, conditionally for college questions
      const shouldSearch = shouldSearchForGeneral || shouldUseWebSearch(message, false, intent);
      
      // Add web search to parallel promises for better performance
      if (shouldSearch) {
        const searchQuery = enhancedMessage !== message ? enhancedMessage : message;
        console.log(`Performing web search in parallel for query: "${searchQuery}" (intent: ${intent})`);
        
        searchPromises.push(
          searchWeb(searchQuery, 5, intent)
            .then(webResults => {
              if (webResults && webResults.length > 0) {
                data.webSearch = webResults;
                console.log(`Found ${webResults.length} web search results`);
              } else {
                // If enhanced query didn't work, try original query as fallback
                if (enhancedMessage !== message) {
                  console.log(`Trying original query for web search: "${message}"`);
                  return searchWeb(message, 5, intent).then(fallbackResults => {
                    if (fallbackResults && fallbackResults.length > 0) {
                      data.webSearch = fallbackResults;
                      console.log(`Found ${fallbackResults.length} results with original query`);
                    }
                  });
                }
              }
            })
            .catch(error => {
              console.error('Web search error:', error);
              // Don't fail the request if web search fails
            })
        );
      }
      
      // Wait for all searches (admin data + web search) to complete in parallel
      await Promise.all(searchPromises);
      
      // After admin data is fetched, check if we need additional web search for college questions
      // This ensures web search happens even if admin data check was premature
      const finalHasAdminData = Object.keys(data).length > 0 && (
        data.knowledge?.length > 0 ||
        data.staff?.length > 0 ||
        data.fees?.length > 0 ||
        data.room ||
        data.classTimetable?.length > 0 ||
        data.examTimetable?.length > 0 ||
        data.contacts?.length > 0 ||
        data.academicPdfs?.length > 0
      );
      
      // If it's a college question but no admin data and no web search yet, search now
      if (isCollegeSpecific && !finalHasAdminData && !data.webSearch) {
        const finalShouldSearch = shouldUseWebSearch(message, false, intent);
        if (finalShouldSearch) {
          try {
            const searchQuery = enhancedMessage !== message ? enhancedMessage : message;
            console.log(`Performing additional web search for college question without admin data: "${searchQuery}"`);
            const webResults = await searchWeb(searchQuery, 5, intent);
            if (webResults && webResults.length > 0) {
              data.webSearch = webResults;
              console.log(`Found ${webResults.length} web search results for college question`);
            }
          } catch (error) {
            console.error('Additional web search error:', error);
          }
        }
      }
    }

    // Construct sources for UI (RAG-style) from knowledge base
    // Skip sources for simple greetings
    const sources = isSimpleGreeting ? [] : (
      data.knowledge?.map((k: any) => ({
        title: k.name || 'Knowledge Entry',
        source: k.source || 'Admin',
        type: k.type || 'General',
        snippet: k.text?.slice(0, 200) + (k.text?.length > 200 ? '...' : ''),
        imageUrl: k.imageUrl || null,
        imageDescription: k.imageDescription || null,
      })) || []
    );

    // Extract images from ALL relevant sources (knowledge base, rooms, staff, etc.)
    const images = isSimpleGreeting ? [] : (() => {
      const allImages: any[] = [];
      const queryLower = message.toLowerCase().trim();
      const queryIntent = detectIntent(message);
      
      // 1. Extract images from knowledge base (if relevant)
      if (data.knowledge && data.knowledge.length > 0) {
        const topKnowledge = data.knowledge[0];
        const hasImage = topKnowledge.imageUrl && 
                        topKnowledge.imageUrl.trim() && 
                        topKnowledge.imageUrl !== 'null' && 
                        topKnowledge.imageUrl !== 'undefined' &&
                        topKnowledge.imageUrl.trim().length > 0;
        
        if (hasImage) {
          const knowledgeText = (topKnowledge.text || '').toLowerCase();
          const knowledgeName = (topKnowledge.name || '').toLowerCase();
          const knowledgeType = (topKnowledge.type || '').toLowerCase();
          
          // Check relevance - show if query matches knowledge content
          const isRelevant = queryLower.includes('admission') || queryLower.includes('admit') ||
                            queryLower.includes('faculty') || queryLower.includes('staff') ||
                            queryLower.includes('fee') || queryLower.includes('payment') ||
                            knowledgeText.includes(queryLower.split(' ')[0]) ||
                            knowledgeName.includes(queryLower.split(' ')[0]);
          
          // Skip if query is about admission but knowledge is about staff/faculty
          if (queryLower.includes('admission') || queryLower.includes('admit')) {
            if (knowledgeType.includes('staff') || knowledgeType.includes('faculty') ||
                knowledgeName.includes('faculty') || knowledgeName.includes('staff')) {
              // Skip this image
            } else if (isRelevant) {
              let imageUrl = topKnowledge.imageUrl.trim();
              if (!imageUrl.startsWith('/') && !imageUrl.startsWith('http')) {
                imageUrl = '/' + imageUrl;
              }
              allImages.push({
                url: imageUrl,
                description: topKnowledge.imageDescription || topKnowledge.name || 'Image from knowledge base',
                title: topKnowledge.name || 'Knowledge Entry',
              });
            }
          } else if (isRelevant) {
            let imageUrl = topKnowledge.imageUrl.trim();
            if (!imageUrl.startsWith('/') && !imageUrl.startsWith('http')) {
              imageUrl = '/' + imageUrl;
            }
            allImages.push({
              url: imageUrl,
              description: topKnowledge.imageDescription || topKnowledge.name || 'Image from knowledge base',
              title: topKnowledge.name || 'Knowledge Entry',
            });
          }
        }
      }
      
      // 2. Extract images from rooms (if a room was found, show its image)
      // If data.room exists, it means a room was found matching the query
      if (data.room) {
        const room = data.room;
        if (room.imageUrl && room.imageUrl.trim() && 
            room.imageUrl !== 'null' && room.imageUrl !== 'undefined' &&
            room.imageUrl.trim().length > 0) {
          let imageUrl = room.imageUrl.trim();
          if (!imageUrl.startsWith('/') && !imageUrl.startsWith('http')) {
            imageUrl = '/' + imageUrl;
          }
          allImages.push({
            url: imageUrl,
            description: `Room ${room.roomCode || ''} - ${room.buildingName || ''}`,
            title: `Room ${room.roomCode || 'Location'}`,
          });
        }
      }
      
      // 3. Extract images from staff (STRICT RULES: Only for single staff member queries)
      // CRITICAL: Only show images when:
      // - User asks for a SINGLE staff member (explicit name query)
      // - User explicitly asks for "photo/image/picture of <name>"
      // NEVER show images for multi-staff queries (department lists, "staff of", etc.)
      if (data.staff && data.staff.length > 0) {
        // Check if this is a multi-staff query (department list, "staff of", etc.)
        const isMultiStaffQuery = queryLower.includes('staff of') ||
                                 queryLower.includes('staff in') ||
                                 queryLower.includes('faculty in') ||
                                 queryLower.includes('teachers in') ||
                                 queryLower.includes('faculty of') ||
                                 queryLower.includes('department') ||
                                 (queryLower.includes('staff') && !queryLower.match(/\b(photo|image|picture|show|display)\b/));
        
        // Check if user explicitly asks for image/photo/picture
        const explicitlyRequestsImage = queryLower.includes('image') ||
                                       queryLower.includes('photo') ||
                                       queryLower.includes('picture') ||
                                       queryLower.includes('show') ||
                                       queryLower.includes('display');
        
        // Only show images if:
        // 1. NOT a multi-staff query (department list)
        // 2. AND (explicitly requests image OR query mentions a specific staff name)
        // 3. AND only ONE staff member matches (single staff query)
        if (!isMultiStaffQuery && (explicitlyRequestsImage || data.staff.length === 1)) {
          // Find the staff member that matches the query (if name is mentioned)
          let staffWithImage = data.staff.find((s: any) => {
            const hasImage = s.avatarUrl && s.avatarUrl.trim() && 
                            s.avatarUrl !== 'null' && s.avatarUrl !== 'undefined' &&
                            s.avatarUrl.trim().length > 0;
            if (!hasImage) return false;
            
            // If query mentions a name, prefer matching staff member
            const staffName = (s.name || '').toLowerCase();
            const nameParts = staffName.split(' ').filter((part: string) => part.length > 2);
            
            // Check if query contains the full name or significant name parts
            return queryLower.includes(staffName) ||
                   nameParts.some((part: string) => queryLower.includes(part)) ||
                   // If only one staff member, use it
                   data.staff.length === 1;
          });
          
          // If no matching staff with image and only one staff member, use it
          if (!staffWithImage && data.staff.length === 1) {
            staffWithImage = data.staff.find((s: any) => 
              s.avatarUrl && s.avatarUrl.trim() && 
              s.avatarUrl !== 'null' && s.avatarUrl !== 'undefined' &&
              s.avatarUrl.trim().length > 0
            );
          }
          
          // Only add image if we found a matching staff member
          if (staffWithImage) {
            let imageUrl = staffWithImage.avatarUrl.trim();
            // Handle base64 data URLs
            if (imageUrl.startsWith('data:')) {
              // Base64 image - use directly
              allImages.push({
                url: imageUrl,
                description: `${staffWithImage.name || 'Staff member'} - ${staffWithImage.designation || ''}`,
                title: staffWithImage.name || 'Staff Member',
              });
            } else {
              // Regular file path
              if (!imageUrl.startsWith('/') && !imageUrl.startsWith('http')) {
                imageUrl = '/' + imageUrl;
              }
              allImages.push({
                url: imageUrl,
                description: `${staffWithImage.name || 'Staff member'} - ${staffWithImage.designation || ''}`,
                title: staffWithImage.name || 'Staff Member',
              });
            }
          }
        }
        // If it's a multi-staff query, DO NOT add any images (text-only response)
      }
      
      return allImages;
    })();
    

    // Get available departments if clarification is needed
    let availableDepartments: string[] = [];
    let clarificationType = '';
    if (needsDeptClarification) {
      availableDepartments = await getAvailableDepartments();
      clarificationType = getClarificationType(message);
    }
    
    // Enhance data with metadata for better LLM understanding
    // Include image availability so LLM knows when images are available
    const hasImages = images.length > 0;
    const imageInfo = hasImages ? images.map((img: any, idx: number) => ({
      index: idx + 1,
      description: img.description || img.title || 'Image',
      title: img.title || 'Image',
    })) : [];
    
    const enhancedData = {
      ...data,
      sources,
      metadata: {
        hasKnowledge: knowledge.length > 0,
        knowledgeCount: knowledge.length,
        hasStaff: data.staff && data.staff.length > 0,
        hasFees: data.fees && data.fees.length > 0,
        hasRoom: !!data.room,
        hasClassTimetable: data.classTimetable && data.classTimetable.length > 0,
        hasExamTimetable: data.examTimetable && data.examTimetable.length > 0,
        hasContacts: data.contacts && data.contacts.length > 0,
        hasAcademicPdfs: data.academicPdfs && data.academicPdfs.length > 0,
        hasImages: hasImages,
        imageCount: images.length,
        imageInfo: imageInfo,
        intent,
        needsDepartmentClarification: needsDeptClarification,
        availableDepartments: availableDepartments,
        clarificationType: clarificationType,
      },
    };

    // Call Groq LLM with enhanced context, conversation history, and detected language
    const llmResponse = await callGroqLLM({
      intent,
      userMessage: message,
      data: enhancedData,
      language: detectedLanguage, // Pass detected language
      conversationHistory: previousMessages, // Pass conversation history for context
     });

    // Clean up the answer to remove any image URLs that might have been included
    let cleanedAnswer = llmResponse.answer;
    
    try {
      if (images.length > 0) {
        // Remove image URLs and file paths from the answer
        images.forEach((img: any) => {
          if (img.url) {
            // Skip base64 data URLs - they're too long and contain special regex characters
            // Base64 URLs shouldn't appear in LLM responses anyway
            if (!img.url.startsWith('data:')) {
              try {
                // Only try to remove non-base64 URLs
                // Escape special regex characters
                const escapedUrl = img.url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                // Limit regex pattern length to prevent issues with very long URLs
                if (escapedUrl.length < 500) {
                  cleanedAnswer = cleanedAnswer.replace(new RegExp(escapedUrl, 'gi'), '');
                }
              } catch (regexError) {
                // If regex creation fails, just try simple string replacement
                console.warn('Failed to create regex for URL removal:', regexError);
                cleanedAnswer = cleanedAnswer.replace(img.url, '');
              }
            }
          }
        });
        
        // Remove common patterns like "/uploads/knowledge/..." or file extensions
        try {
          cleanedAnswer = cleanedAnswer.replace(/\/uploads\/knowledge\/[^\s\)]+/gi, '');
          cleanedAnswer = cleanedAnswer.replace(/\/uploads\/staff\/[^\s\)]+/gi, '');
          cleanedAnswer = cleanedAnswer.replace(/\/uploads\/rooms\/[^\s\)]+/gi, '');
          cleanedAnswer = cleanedAnswer.replace(/\([^)]*\.(jpg|jpeg|png|gif|webp)[^)]*\)/gi, '');
          // Remove base64 data URL patterns if they somehow got into the response
          // Use a more specific pattern that won't cause regex issues
          cleanedAnswer = cleanedAnswer.replace(/data:image\/[^;]+;base64,[A-Za-z0-9+/=]{50,}/gi, '');
        } catch (patternError) {
          console.warn('Error removing image patterns:', patternError);
        }
        
        // Clean up any double spaces or awkward spacing
        cleanedAnswer = cleanedAnswer.replace(/\s+/g, ' ').trim();
      }
    } catch (cleaningError) {
      // If cleaning fails, just use the original answer
      console.error('Error cleaning answer:', cleaningError);
      cleanedAnswer = llmResponse.answer;
    }


    // Save user message
    await prisma.message.create({
      data: {
        conversationId: conversation.id,
        sender: 'user',
        content: message,
      },
    });

    // Save assistant response with images if available
    await prisma.message.create({
      data: {
        conversationId: conversation.id,
        sender: 'assistant',
        content: cleanedAnswer,
        images: images.length > 0 ? JSON.stringify(images) : null,
      },
    });

    // Update conversation timestamp
    await prisma.conversation.update({
      where: { id: conversation.id },
      data: { updatedAt: new Date() },
    });
    
    console.log('📤 Sending response with:', {
      answerLength: cleanedAnswer.length,
      imagesCount: images.length,
      imageUrls: images.map((img: any) => img.url),
    });
    
    return NextResponse.json({
      answer: cleanedAnswer,
      sources: llmResponse.sources,
      images: images, // Include images from knowledge base
      conversationId: conversation.id,
    });
   } catch (error: any) {
    console.error('Chat API error:', error);
    console.error('Error stack:', error?.stack);
    return NextResponse.json(
      { 
        error: error?.message || 'Internal server error',
        answer: "I'm sorry, I encountered an error processing your request. Please try again or contact support if the issue persists.",
        sources: []
      },
       { status: 500 }
    );
  }
}

