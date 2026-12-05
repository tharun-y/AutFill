#!/usr/bin/env node
/**
 * Pre-Production Security & Configuration Checker
 * Run this before deploying to production
 * Usage: node scripts/pre-production-check.js
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CHECKS = {
  PASSED: '✅',
  FAILED: '❌',
  WARNING: '⚠️',
  INFO: 'ℹ️'
};

let failCount = 0;
let warnCount = 0;

function log(status, message) {
  console.log(`${status} ${message}`);
  if (status === CHECKS.FAILED) failCount++;
  if (status === CHECKS.WARNING) warnCount++;
}

function checkFileExists(filePath, description) {
  if (fs.existsSync(filePath)) {
    log(CHECKS.PASSED, `${description} exists`);
    return true;
  } else {
    log(CHECKS.FAILED, `${description} NOT FOUND at ${filePath}`);
    return false;
  }
}

function checkEnvFile(filePath, requiredVars) {
  if (!fs.existsSync(filePath)) {
    log(CHECKS.WARNING, `${filePath} not found (optional for production)`);
    return;
  }
  
  const content = fs.readFileSync(filePath, 'utf8');
  requiredVars.forEach(varName => {
    if (content.includes(`${varName}=`)) {
      const match = content.match(new RegExp(`${varName}=(.+)`));
      const value = match ? match[1].trim() : '';
      
      // Check for placeholder values
      if (value.includes('localhost') && varName === 'VITE_API_URL') {
        log(CHECKS.FAILED, `${varName} still points to localhost - must be HTTPS production URL`);
      } else if (value.includes('<') || value.includes('CHANGE') || value === '') {
        log(CHECKS.FAILED, `${varName} has placeholder value - must be set`);
      } else if (varName === 'VITE_API_URL' && !value.startsWith('https://')) {
        log(CHECKS.FAILED, `${varName} must use HTTPS in production`);
      } else {
        log(CHECKS.PASSED, `${varName} is configured`);
      }
    } else {
      log(CHECKS.WARNING, `${varName} not found in ${filePath}`);
    }
  });
}

function checkManifest() {
  const manifestPath = path.join(__dirname, '..', 'public', 'manifest.json');
  if (!checkFileExists(manifestPath, 'manifest.json')) return;
  
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  
  // Check version format
  if (/^\d+\.\d+\.\d+$/.test(manifest.version)) {
    log(CHECKS.PASSED, `Version ${manifest.version} follows semver`);
  } else {
    log(CHECKS.FAILED, `Version ${manifest.version} invalid - use X.Y.Z format`);
  }
  
  // Check permissions
  const dangerousPerms = ['<all_urls>', 'tabs', 'webNavigation', 'history', 'bookmarks'];
  const hasPermissions = manifest.permissions || [];
  const hasDangerous = dangerousPerms.filter(p => hasPermissions.includes(p));
  
  if (hasDangerous.length === 0) {
    log(CHECKS.PASSED, 'No dangerous permissions requested');
  } else {
    log(CHECKS.WARNING, `Dangerous permissions: ${hasDangerous.join(', ')} - justify in store listing`);
  }
  
  // Check icons
  const iconSizes = ['16', '32', '48', '128'];
  if (manifest.icons) {
    iconSizes.forEach(size => {
      const iconPath = path.join(__dirname, '..', 'public', manifest.icons[size]);
      checkFileExists(iconPath, `Icon ${size}x${size}`);
    });
  } else {
    log(CHECKS.FAILED, 'No icons defined in manifest');
  }
  
  // Check CSP
  if (manifest.content_security_policy) {
    if (manifest.content_security_policy.extension_pages.includes("'unsafe-eval'")) {
      log(CHECKS.FAILED, "CSP contains 'unsafe-eval' - security risk");
    } else {
      log(CHECKS.PASSED, 'CSP does not use unsafe-eval');
    }
  } else {
    log(CHECKS.INFO, 'No explicit CSP (using default - acceptable)');
  }
}

function checkBuildOutput() {
  const distPath = path.join(__dirname, '..', 'dist');
  
  if (!fs.existsSync(distPath)) {
    log(CHECKS.FAILED, 'dist/ folder not found - run npm run build first');
    return;
  }
  
  log(CHECKS.PASSED, 'dist/ folder exists');
  
  // Check required files
  const requiredFiles = [
    'manifest.json',
    'index.html',
    'dashboard.html',
    'service-worker.js'
  ];
  
  requiredFiles.forEach(file => {
    checkFileExists(path.join(distPath, file), `dist/${file}`);
  });
  
  // Check if .env files leaked into dist
  const envFiles = ['dist/.env', 'dist/.env.local', 'dist/.env.production'];
  envFiles.forEach(file => {
    if (fs.existsSync(path.join(__dirname, '..', file))) {
      log(CHECKS.FAILED, `${file} found in build output - SECURITY RISK`);
    }
  });
  
  // Check API URL in built files
  const indexPath = path.join(distPath, 'index.html');
  if (fs.existsSync(indexPath)) {
    const indexContent = fs.readFileSync(indexPath, 'utf8');
    if (indexContent.includes('localhost') || indexContent.includes('127.0.0.1')) {
      log(CHECKS.WARNING, 'dist/index.html contains localhost references - verify API_BASE');
    }
  }
}

function checkDependencies() {
  console.log('\n📦 Checking Dependencies...\n');
  
  const packagePath = path.join(__dirname, '..', 'package.json');
  const pkg = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
  
  // Check for known vulnerable packages (basic check)
  const suspiciousPackages = ['event-stream', 'flatmap-stream'];
  const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
  
  let hasSuspicious = false;
  Object.keys(allDeps).forEach(dep => {
    if (suspiciousPackages.includes(dep)) {
      log(CHECKS.FAILED, `Suspicious package detected: ${dep}`);
      hasSuspicious = true;
    }
  });
  
  if (!hasSuspicious) {
    log(CHECKS.PASSED, 'No known suspicious packages detected');
  }
  
  log(CHECKS.INFO, 'Run "npm audit" for full vulnerability scan');
}

function checkCodeQuality() {
  console.log('\n🔍 Code Quality Checks...\n');
  
  // Check for common security anti-patterns
  const srcPath = path.join(__dirname, '..', 'src');
  
  function scanDirectory(dir) {
    const files = fs.readdirSync(dir);
    
    files.forEach(file => {
      const filePath = path.join(dir, file);
      const stat = fs.statSync(filePath);
      
      if (stat.isDirectory()) {
        scanDirectory(filePath);
      } else if (file.endsWith('.js') || file.endsWith('.jsx')) {
        const content = fs.readFileSync(filePath, 'utf8');
        
        // Check for eval (security risk)
        if (content.includes('eval(') && !content.includes('// eval allowed')) {
          log(CHECKS.FAILED, `${filePath} contains eval() - SECURITY RISK`);
        }
        
        // Check for innerHTML (XSS risk)
        if (content.includes('.innerHTML') && !content.includes('// innerHTML safe')) {
          log(CHECKS.WARNING, `${filePath} uses innerHTML - verify XSS protection`);
        }
        
        // Check for dangerouslySetInnerHTML
        if (content.includes('dangerouslySetInnerHTML')) {
          log(CHECKS.WARNING, `${filePath} uses dangerouslySetInnerHTML - verify sanitization`);
        }
        
        // Check for console.log with password
        if (content.match(/console\.log.*password/i)) {
          log(CHECKS.FAILED, `${filePath} logs password - REMOVE BEFORE PRODUCTION`);
        }
      }
    });
  }
  
  try {
    scanDirectory(srcPath);
    log(CHECKS.PASSED, 'Basic code security scan complete');
  } catch (err) {
    log(CHECKS.WARNING, `Code scan incomplete: ${err.message}`);
  }
}

// Main execution
console.log('\n🔒 AutFill Pre-Production Security Check\n');
console.log('='.repeat(50));
console.log('\n📋 Configuration Checks...\n');

checkEnvFile('.env.production', ['VITE_API_URL']);
checkEnvFile('backend/.env.production', [
  'JWT_SECRET',
  'DATABASE_URL',
  'GROQ_API_KEY',
  'NODE_ENV'
]);

console.log('\n📦 Build Checks...\n');
checkManifest();
checkBuildOutput();

checkDependencies();
checkCodeQuality();

console.log('\n' + '='.repeat(50));
console.log('\n📊 Summary:\n');

if (failCount === 0 && warnCount === 0) {
  console.log('✅ ALL CHECKS PASSED - Ready for production!');
  process.exit(0);
} else if (failCount === 0) {
  console.log(`⚠️  ${warnCount} WARNING(S) - Review before deploying`);
  console.log('\nWarnings are non-critical but should be addressed.');
  process.exit(0);
} else {
  console.log(`❌ ${failCount} CRITICAL ISSUE(S) - DO NOT DEPLOY`);
  if (warnCount > 0) {
    console.log(`⚠️  ${warnCount} WARNING(S)`);
  }
  console.log('\nFix critical issues before production deployment.');
  process.exit(1);
}
