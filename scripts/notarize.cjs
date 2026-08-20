const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

async function sign(context) {
  const files = context.artifactPaths;
  
  if (!files || files.length === 0) {
    console.log('No files to sign');
    return;
  }

  console.log('Signing files with Azure Code Signing...');
  
  for (const file of files) {
    if (!file.endsWith('.exe')) {
      console.log(`Skipping non-exe file: ${file}`);
      continue;
    }

    console.log(`\nSigning: ${file}`);
    
    try {
      const signScript = path.join(__dirname, 'sign.ps1');
      if (!fs.existsSync(signScript)) {
        throw new Error(`Signing script not found: ${signScript}`);
      }
      
      const cmd = `powershell -NoProfile -ExecutionPolicy Bypass -File "${signScript}" "${file}"`;
      execSync(cmd, { stdio: 'inherit' });
      console.log(`✓ Successfully signed: ${file}`);
    } catch (error) {
      console.error(`✗ Failed to sign ${file}: ${error.message}`);
      throw error;
    }
  }

  console.log('\n✓ All files signed successfully');
}

exports.default = sign;

