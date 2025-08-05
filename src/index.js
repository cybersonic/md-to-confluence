import fs from 'fs';
import crypto from 'crypto';
import { marked } from 'marked';
import fetch from 'node-fetch';

// Custom renderer for <code></code> blocks
const renderer = {
  code(code, infostring, escaped) {
    return `<ac:structured-macro ac:name="code"><ac:plain-text-body><![CDATA[${code}]]></ac:plain-text-body></ac:structured-macro>`;
  }
};

marked.setOptions({
  mangle: false,
  headerIds: false
});

marked.use({ renderer });

/**
 * Configuration class for Confluence connection
 */
export class ConfluenceConfig {
  constructor(options = {}) {
    this.userEmail = options.userEmail || process.env.CONFLUENCE_DOC_EMAIL;
    this.apiToken = options.apiToken || process.env.CONFLUENCE_DOC_TOKEN;
    this.confluenceUrl = options.confluenceUrl || process.env.CONFLUENCE_URL;
    this.repoUrl = options.repoUrl || '';
    
    if (!this.userEmail || !this.apiToken) {
      throw new Error("userEmail and apiToken are required. Set them via options or environment variables CONFLUENCE_DOC_EMAIL and CONFLUENCE_DOC_TOKEN");
    }
    
    if (!this.confluenceUrl) {
      throw new Error("confluenceUrl is required. Set it via options or environment variable CONFLUENCE_URL");
    }
  }

  getAuthHeader() {
    return `Basic ${Buffer.from(`${this.userEmail}:${this.apiToken}`).toString('base64')}`;
  }
}

/**
 * Get the latest version of a Confluence page
 * @param {string} contentID - The Confluence page ID
 * @param {ConfluenceConfig} config - Configuration object
 * @returns {Promise<Object>} Latest version data
 */
export async function getLatestVersion(contentID, config) {
  try {
    const response = await fetch(`${config.confluenceUrl}/wiki/rest/api/content/${contentID}/version`, {
      method: 'GET',
      headers: {
        'Authorization': config.getAuthHeader(),
        'Accept': 'application/json'
      }
    });
    
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }
    
    const data = await response.json();
    // TODO: Handle pagination if there are more than 200 versions
    return data.results[0];
  } catch (err) {
    throw new Error(`Failed to get latest version: ${err.message}`);
  }
}

/**
 * Update Confluence page content
 * @param {Object} contentBody - The content body to update
 * @param {ConfluenceConfig} config - Configuration object
 * @returns {Promise<Object>} Update response
 */
export async function updateContent(contentBody, config) {
  try {
    const body = JSON.stringify(contentBody);
    
    const response = await fetch(`${config.confluenceUrl}/wiki/api/v2/pages/${contentBody.id}`, {
      method: 'PUT',
      headers: {
        'Authorization': config.getAuthHeader(),
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        'User-Agent': 'MD to Confluence Publisher'
      },
      body: body
    });
    
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }
    
    return await response.json();
  } catch (err) {
    throw new Error(`Failed to update content: ${err.message}`);
  }
}

/**
 * Convert markdown to Confluence storage format
 * @param {string} markdownContent - Raw markdown content
 * @param {Object} options - Options for conversion
 * @returns {Object} Converted content with title and HTML
 */
export function convertMarkdownToConfluence(markdownContent, options = {}) {
  const tokens = marked.lexer(markdownContent);
  let title = 'Untitled';
  
  // Find the first heading token for the title
  const headingToken = tokens.find(token => token.type === 'heading' && token.depth === 1);
  if (headingToken) {
    title = headingToken.text;
    // Remove the title token from processing
    const index = tokens.indexOf(headingToken);
    tokens.splice(index, 1);
  }
  
  let pageHTML = marked.parser(tokens);
  
  // Add source attribution if provided
  if (options.sourceFile && options.repoUrl) {
    pageHTML += `<hr/><strong>Auto-Generated from</strong> <a href="${options.repoUrl}/${options.sourceFile}">${options.sourceFile}</a>`;
  } else if (options.sourceFile) {
    pageHTML += `<hr/><strong>Auto-Generated from</strong> ${options.sourceFile}`;
  }
  
  return { title, html: pageHTML };
}

/**
 * Calculate hash of content for change detection
 * @param {string} content - Content to hash
 * @returns {string} SHA256 hash
 */
export function calculateContentHash(content) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

/**
 * Publish a markdown file to Confluence
 * @param {string} pageId - Confluence page ID
 * @param {string} markdownFilePath - Path to markdown file
 * @param {ConfluenceConfig} config - Configuration object
 * @param {Object} options - Additional options
 * @returns {Promise<Object>} Publication result
 */
export async function publishMarkdownToConfluence(pageId, markdownFilePath, config, options = {}) {
  try {
    // Read markdown file
    const markdownContent = fs.readFileSync(markdownFilePath, 'utf8');
    const contentHash = calculateContentHash(markdownContent);
    
    // Get current version from Confluence
    const latestVersion = await getLatestVersion(pageId, config);
    const { number: versionNum, message: versionHash } = latestVersion;
    
    // Check if content has changed
    if (versionHash === contentHash) {
      return {
        success: false,
        message: 'Content unchanged, skipping update',
        pageId,
        version: versionNum
      };
    }
    
    // Convert markdown to Confluence format
    const { title, html } = convertMarkdownToConfluence(markdownContent, {
      sourceFile: options.sourceFile || markdownFilePath,
      repoUrl: config.repoUrl
    });
    
    // Prepare update payload
    const updatePayload = {
      id: pageId,
      status: 'current',
      title: title,
      body: {
        representation: 'storage',
        value: html
      },
      version: {
        number: versionNum + 1,
        message: contentHash
      }
    };
    
    // Update Confluence page
    const response = await updateContent(updatePayload, config);
    
    return {
      success: true,
      message: 'Page updated successfully',
      pageId,
      version: versionNum + 1,
      title,
      response
    };
    
  } catch (err) {
    throw new Error(`Failed to publish markdown to Confluence: ${err.message}`);
  }
}

/**
 * Publish multiple markdown files using a mapping configuration
 * @param {Object} pageMapping - Object mapping page IDs to file paths
 * @param {ConfluenceConfig} config - Configuration object
 * @param {Object} options - Additional options
 * @returns {Promise<Array>} Array of publication results
 */
export async function publishMultiplePages(pageMapping, config, options = {}) {
  const results = [];
  const workingDir = options.workingDir || process.cwd();
  
  for (const [pageId, filePath] of Object.entries(pageMapping)) {
    try {
      const fullPath = `${workingDir}/${filePath}`;
      const result = await publishMarkdownToConfluence(pageId, fullPath, config, {
        sourceFile: filePath,
        ...options
      });
      results.push({ pageId, filePath, ...result });
    } catch (err) {
      results.push({
        pageId,
        filePath,
        success: false,
        error: err.message
      });
    }
  }
  
  return results;
}

/**
 * Load pages configuration from JSON file
 * @param {string} configPath - Path to pages.json file
 * @returns {Object} Pages configuration
 */
export function loadPagesConfig(configPath = 'pages.json') {
  try {
    const configContent = fs.readFileSync(configPath, 'utf8');
    return JSON.parse(configContent);
  } catch (err) {
    throw new Error(`Failed to load pages config from ${configPath}: ${err.message}`);
  }
}
