#!/usr/bin/env node

import fs from 'fs';
import path from 'path';
import { ConfluenceConfig, publishMultiplePages, publishMarkdownToConfluence, loadPagesConfig } from './index.js';

function showUsage() {
  console.log(`
Usage: md2confluence [options]

Options:
  -c, --config <path>     Path to pages.json config file (default: ./pages.json)
  -f, --file <path>       Single markdown file to publish
  -p, --page-id <id>      Confluence page ID (required when using --file)
  -u, --url <url>         Confluence URL (e.g., https://company.atlassian.net)
  -h, --help              Show this help message

Environment Variables:
  CONFLUENCE_DOC_EMAIL    Your Confluence email
  CONFLUENCE_DOC_TOKEN    Your Confluence API token
  CONFLUENCE_URL          Your Confluence URL (can be overridden with --url)

Examples:
  # Publish multiple pages using default pages.json
  md2confluence

  # Publish multiple pages using custom config file
  md2confluence --config my-pages.json

  # Publish single file to specific page
  md2confluence --file README.md --page-id 123456789

  # Use custom Confluence URL
  md2confluence --url https://mycompany.atlassian.net

  # Combine options
  md2confluence --config docs/pages.json --url https://mycompany.atlassian.net
`);
}

function parseArgs(args) {
  const options = {};
  
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    
    switch (arg) {
      case '-c':
      case '--config':
        options.configPath = args[++i];
        break;
      case '-f':
      case '--file':
        options.filePath = args[++i];
        break;
      case '-p':
      case '--page-id':
        options.pageId = args[++i];
        break;
      case '-u':
      case '--url':
        options.confluenceUrl = args[++i];
        break;
      case '-h':
      case '--help':
        options.help = true;
        break;
      default:
        if (arg.startsWith('-')) {
          console.error(`Unknown option: ${arg}`);
          process.exit(1);
        }
        break;
    }
  }
  
  return options;
}

async function main() {
  const args = process.argv.slice(2);
  const options = parseArgs(args);
  
  if (options.help) {
    showUsage();
    process.exit(0);
  }
  
  try {
    if (options.filePath && options.pageId) {
      // Initialize Confluence configuration for single file mode
      const configOptions = {};
      if (options.confluenceUrl) {
        configOptions.confluenceUrl = options.confluenceUrl;
      }
      const config = new ConfluenceConfig(configOptions);
      // Single file mode
      console.log(`Publishing ${options.filePath} to page ${options.pageId}...`);
      
      const result = await publishMarkdownToConfluence(
        options.pageId,
        options.filePath,
        config,
        { sourceFile: options.filePath }
      );
      
      if (result.success) {
        console.log(`✅ Successfully published "${result.title}" (version ${result.version})`);
      } else {
        console.log(`ℹ️  ${result.message}`);
      }
      
    } else if (options.configPath || fs.existsSync('pages.json')) {
      // Multiple pages mode using config file
      const configPath = options.configPath || 'pages.json';
      
      if (!fs.existsSync(configPath)) {
        console.error(`❌ Config file not found: ${configPath}`);
        process.exit(1);
      }
      
      console.log(`Loading configuration from ${configPath}...`);
      const pageMapping = loadPagesConfig(configPath);
      
      // Initialize Confluence configuration for multiple pages mode
      const configOptions = {};
      if (options.confluenceUrl) {
        configOptions.confluenceUrl = options.confluenceUrl;
      }
      const config = new ConfluenceConfig(configOptions);
      
      console.log(`Publishing ${Object.keys(pageMapping).length} pages...`);
      const results = await publishMultiplePages(pageMapping, config);
      
      // Report results
      let successCount = 0;
      let skippedCount = 0;
      let errorCount = 0;
      
      results.forEach(result => {
        if (result.success === true) {
          console.log(`✅ ${result.filePath} → "${result.title}" (version ${result.version})`);
          successCount++;
        } else if (result.success === false && !result.error) {
          console.log(`ℹ️  ${result.filePath} → ${result.message}`);
          skippedCount++;
        } else {
          console.log(`❌ ${result.filePath} → ${result.error}`);
          errorCount++;
        }
      });
      
      console.log(`\nSummary: ${successCount} updated, ${skippedCount} skipped, ${errorCount} errors`);
      
      if (errorCount > 0) {
        process.exit(1);
      }
      
    } else {
      console.error('❌ Either provide --file and --page-id, or ensure pages.json exists');
      console.error('Use --help for usage information');
      process.exit(1);
    }
    
  } catch (error) {
    console.error(`❌ Error: ${error.message}`);
    process.exit(1);
  }
}

// Run CLI if this file is executed directly
if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(error => {
    console.error(`❌ Unexpected error: ${error.message}`);
    process.exit(1);
  });
}

export { main, parseArgs, showUsage };
