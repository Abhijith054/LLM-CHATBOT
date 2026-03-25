/**
 * Web search utility for fetching information from the internet
 * Uses DuckDuckGo Instant Answer API and web scraping for comprehensive results
 */

interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
  source: string;
}

/**
 * Search the web using DuckDuckGo HTML API
 * This is free and doesn't require an API key
 * Note: DuckDuckGo may change their HTML structure, so this is a best-effort approach
 */
async function searchDuckDuckGo(query: string): Promise<WebSearchResult[]> {
  try {
    // Use DuckDuckGo HTML API (free, no API key required)
    const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}&kl=en-us`;
    
    const response = await fetch(searchUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      // Add timeout
      signal: AbortSignal.timeout(10000), // 10 second timeout
    });

    if (!response.ok) {
      console.warn(`DuckDuckGo HTML search returned status ${response.status}`);
      return [];
    }

    const html = await response.text();
    const results: WebSearchResult[] = [];

    // Try multiple regex patterns for DuckDuckGo HTML structure (they change it sometimes)
    // Pattern 1: Modern DuckDuckGo structure
    const titlePatterns = [
      /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([^<]+)<\/a>/gi,
      /<a[^>]*href="([^"]+)"[^>]*class="[^"]*result__a[^"]*"[^>]*>([^<]+)<\/a>/gi,
      /<h2[^>]*><a[^>]*href="([^"]+)"[^>]*>([^<]+)<\/a><\/h2>/gi,
    ];

    const snippetPatterns = [
      /<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([^<]+)<\/a>/gi,
      /<span[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([^<]+)<\/span>/gi,
      /<div[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([^<]+)<\/div>/gi,
    ];

    const links: Array<{ url: string; title: string }> = [];
    
    // Try all title patterns
    for (const pattern of titlePatterns) {
      let match;
      while ((match = pattern.exec(html)) !== null && links.length < 5) {
        const url = match[1];
        const title = match[2].replace(/<[^>]*>/g, '').trim();
        if (url && title && !url.includes('duckduckgo.com')) {
          links.push({ url, title });
          break; // Found working pattern
        }
      }
      if (links.length > 0) break; // Use first working pattern
    }

    const snippets: string[] = [];
    for (const pattern of snippetPatterns) {
      let snippetMatch;
      while ((snippetMatch = pattern.exec(html)) !== null && snippets.length < 5) {
        const snippet = snippetMatch[1].replace(/<[^>]*>/g, '').trim();
        if (snippet) {
          snippets.push(snippet);
          break;
        }
      }
      if (snippets.length > 0) break;
    }

    // Combine links and snippets
    for (let i = 0; i < Math.min(links.length, 5); i++) {
      results.push({
        title: links[i].title,
        url: links[i].url,
        snippet: snippets[i] || 'Click to view more information',
        source: 'Web Search',
      });
    }

    return results;
  } catch (error: any) {
    // Handle timeout or other errors gracefully
    if (error.name === 'AbortError' || error.name === 'TimeoutError') {
      console.warn('Web search timeout - query took too long');
    } else {
      console.error('DuckDuckGo HTML search error:', error);
    }
    return [];
  }
}

/**
 * Alternative: Use DuckDuckGo Instant Answer API (better for structured data)
 */
async function searchDuckDuckGoInstantAnswer(query: string): Promise<WebSearchResult[]> {
  try {
    const apiUrl = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
    
    const response = await fetch(apiUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; CampusAssistant/1.0)',
      },
    });

    if (!response.ok) {
      throw new Error(`DuckDuckGo API failed: ${response.status}`);
    }

    const data = await response.json();
    const results: WebSearchResult[] = [];

    // Extract abstract (main answer)
    if (data.Abstract && data.AbstractText) {
      results.push({
        title: data.Heading || query,
        url: data.AbstractURL || '',
        snippet: data.AbstractText,
        source: 'DuckDuckGo Instant Answer',
      });
    }

    // Extract related topics
    if (data.RelatedTopics && Array.isArray(data.RelatedTopics)) {
      data.RelatedTopics.slice(0, 4).forEach((topic: any) => {
        if (topic.Text && topic.FirstURL) {
          results.push({
            title: topic.Text.split(' - ')[0] || topic.Text.substring(0, 100),
            url: topic.FirstURL,
            snippet: topic.Text,
            source: 'DuckDuckGo',
          });
        }
      });
    }

    return results;
  } catch (error) {
    console.error('DuckDuckGo Instant Answer error:', error);
    return [];
  }
}

/**
 * Main web search function
 * Combines multiple sources for comprehensive results
 * Enhanced with better query handling and multiple search strategies
 */
export async function searchWeb(query: string, maxResults: number = 5, intent?: string): Promise<WebSearchResult[]> {
  if (!query || query.trim().length === 0) {
    return [];
  }

  // Skip web search for very simple queries (greetings, etc.)
  const simplePatterns = /^(hi|hello|hey|thanks|thank you|bye|goodbye|ok|yes|no)$/i;
  if (simplePatterns.test(query.trim())) {
    return [];
  }

  try {
    // Optimize query for better search results
    const optimizedQuery = getOptimizedWebSearchQuery(query, intent);
    
    // Try multiple search strategies in parallel for better coverage
    const searchPromises = [
      // Strategy 1: Instant Answer API (best for factual queries)
      searchDuckDuckGoInstantAnswer(optimizedQuery).catch(() => [] as WebSearchResult[]),
      // Strategy 2: Original query (in case optimization removed important context)
      searchDuckDuckGoInstantAnswer(query).catch(() => [] as WebSearchResult[]),
      // Strategy 3: HTML scraping for broader results
      searchDuckDuckGo(optimizedQuery).catch(() => [] as WebSearchResult[]),
    ];
    
    const [instantResults, originalInstantResults, htmlResults] = await Promise.all(searchPromises);
    
    // Combine all results, prioritizing Instant Answer results
    let results: WebSearchResult[] = [];
    const seenUrls = new Set<string>();
    const seenTitles = new Set<string>();
    
    // Add Instant Answer results first (usually highest quality)
    [...instantResults, ...originalInstantResults].forEach(result => {
      const urlKey = result.url.toLowerCase();
      const titleKey = result.title.toLowerCase().substring(0, 50);
      if (!seenUrls.has(urlKey) && !seenTitles.has(titleKey) && results.length < maxResults * 2) {
        seenUrls.add(urlKey);
        seenTitles.add(titleKey);
        results.push(result);
      }
    });
    
    // Add HTML results to fill gaps
    htmlResults.forEach(result => {
      const urlKey = result.url.toLowerCase();
      const titleKey = result.title.toLowerCase().substring(0, 50);
      if (!seenUrls.has(urlKey) && !seenTitles.has(titleKey) && results.length < maxResults * 2) {
        seenUrls.add(urlKey);
        seenTitles.add(titleKey);
        results.push(result);
      }
    });
    
    // Rank and deduplicate results
    // Prioritize results with longer, more informative snippets
    results = results
      .sort((a, b) => {
        // Prioritize Instant Answer source
        if (a.source.includes('Instant Answer') && !b.source.includes('Instant Answer')) return -1;
        if (!a.source.includes('Instant Answer') && b.source.includes('Instant Answer')) return 1;
        // Then by snippet length (longer = more info)
        return b.snippet.length - a.snippet.length;
      })
      .slice(0, maxResults);
    
    // If still no results and query is long, try a simplified version
    if (results.length === 0 && query.length > 20) {
      const simplifiedQuery = query.split(/\s+/).slice(0, 5).join(' '); // First 5 words
      if (simplifiedQuery.length > 5) {
        console.log(`Trying simplified query for web search: "${simplifiedQuery}"`);
        const fallbackResults = await searchDuckDuckGoInstantAnswer(simplifiedQuery).catch(() => []);
        if (fallbackResults.length > 0) {
          return fallbackResults.slice(0, maxResults);
        }
      }
    }

    return results;
  } catch (error) {
    console.error('Web search error:', error);
    return [];
  }
}

/**
 * Optimize query for web search by removing college-specific context that might limit results
 */
export function getOptimizedWebSearchQuery(query: string, intent?: string): string {
  let optimized = query.trim();
  
  // Remove college-specific terms that might limit search results
  const collegeTerms = [
    'college', 'campus', 'university', 'institution', 'school',
    'pce', 'pcet', 'polytechnic',
  ];
  
  const words = optimized.split(/\s+/);
  const filteredWords = words.filter(word => {
    const wordLower = word.toLowerCase().replace(/[^\w]/g, '');
    return !collegeTerms.some(term => wordLower.includes(term));
  });
  
  // Keep at least some words
  if (filteredWords.length > 0 && filteredWords.length >= words.length * 0.6) {
    optimized = filteredWords.join(' ');
  }
  
  // Add context if query is too short or vague
  if (optimized.length < 10) {
    // Keep original if too short after filtering
    optimized = query.trim();
  }
  
  return optimized || query.trim();
}

/**
 * Check if a query might benefit from web search
 * Returns true if the query seems to require current/recent information or general knowledge
 * Enhanced to be more liberal and answer "out of the box" questions intelligently
 */
export function shouldUseWebSearch(query: string, hasAdminData: boolean, intent?: string): boolean {
  const queryLower = query.toLowerCase().trim();
  
  // Skip obvious greetings or simple responses
  const skipPatterns = /^(hi|hello|hey|thanks|thank you|bye|goodbye|ok|yes|no|sure|alright)$/i;
  if (skipPatterns.test(queryLower)) {
    return false;
  }
  
  // Check if query is college-specific (has college-related keywords)
  const collegeKeywords = [
    'college', 'campus', 'university', 'pce', 'pcet', 'polytechnic',
    'fee', 'fees', 'staff', 'faculty', 'room', 'timetable', 'exam',
    'department', 'dept', 'hod', 'cse', 'mechanical', 'electrical',
    'admission', 'enroll', 'semester', 'subject', 'program',
  ];
  
  const isCollegeSpecific = collegeKeywords.some(keyword => queryLower.includes(keyword));
  
  // SMART LOGIC: For general knowledge questions, ALWAYS use web search
  // Check for general knowledge patterns first (more aggressive)
  const generalKnowledgePatterns = [
    // Question words at start
    /^(what|who|where|when|why|how|explain|define|tell me about|what is|who is|how to|why is|can you|could you|describe)/i,
    // Question patterns in text
    /\b(meaning of|information about|details about|explain|define|what does|what is|who is|how to|why is|describe|tell me|show me)\b/i,
    // Ends with question mark
    /\?$/,
    // General information requests
    /\b(tell me|show me|give me|find|search|help me understand|i want to know|i need to know|i'm curious|i wonder)\b/i,
    // Definition/explanation patterns
    /\b(what's|who's|where's|when's|why's|how's|what are|who are|where are|when are|why are|how are)\b/i,
    // How-to and explanation patterns
    /\b(how to|how do|how does|how can|how did|why do|why does|why is|why are)\b/i,
  ];
  
  const isGeneralKnowledgeQuestion = generalKnowledgePatterns.some(pattern => pattern.test(query));
  
  // If it's clearly a general knowledge question, ALWAYS use web search
  if (isGeneralKnowledgeQuestion && !isCollegeSpecific) {
    return true; // Always search for general knowledge questions
  }
  
  // If query is college-specific and we have admin data, check if it needs external info
  if (isCollegeSpecific && hasAdminData) {
    // Use web search for queries that clearly need external/general knowledge
    const externalInfoPatterns = [
      // Time-based queries
      /\b(current|today|now|latest|recent|recently|latest news|current news|what's happening)\b/i,
      // Definition/explanation queries
      /\b(what is|what are|what was|what were|what does|what do|who is|who are|who was|who were|explain|define|meaning|describe)\b/i,
      // General knowledge queries
      /\b(how does|how do|how did|how to|how can|why is|why are|why does|why do)\b/i,
      // Information about queries
      /\b(information about|details about|tell me about|know about|learn about|facts about)\b/i,
      // Comparison or general queries
      /\b(compare|difference|differences|similar|similarities|versus|vs)\b/i,
      // Questions that need external knowledge
      /\b(history of|about|regarding|concerning)\b/i,
    ];
    
    // Check if query needs external information
    return externalInfoPatterns.some(pattern => pattern.test(query));
  }
  
  // For non-college questions, ALWAYS use web search (out of the box questions)
  if (!isCollegeSpecific) {
    // Non-college questions - ALWAYS search (these are "out of the box" questions)
    // Only skip very short single-word queries that aren't questions
    if (queryLower.length < 3) return false;
    // Always search for non-college questions (out of the box)
    return true;
  }
  
  // For college-specific queries without admin data, allow web search
  if (!hasAdminData) {
    // If no admin data, use web search liberally
    return isGeneralKnowledgeQuestion || queryLower.length > 8;
  }
  
  // Default: use web search for general knowledge questions
  return isGeneralKnowledgeQuestion;
}
