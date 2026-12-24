import type sqlite3 from 'sqlite3';
import { SlashCommandBuilder, ChatInputCommandInteraction, GuildMember } from 'discord.js';
import { checkLicence, type FfvlAnswer } from '../../utils/ffvl.js';
import { findActivated, findTakenByOther, insertLicence, openDb } from '../../utils/licenceDb.js';
import { getParisDate } from '../../utils/parisDate.js';
import { licenceRoleName, normalizeLicence, yearsToGrant } from '../../utils/licenceRoles.js';

// Creates an Object in JSON with the data required by Discord's API to create a SlashCommand
export const create = () => {
  const command = new SlashCommandBuilder()
    .setName('licence')
    .setDescription('Active ta licence FFVL pour obtenir l\'accès complet au Discord')
    .addStringOption(option =>
      option.setName('numero_licence')
        .setDescription('Ton numéro de licence FFVL (https://intranet.ffvl.fr)')
        .setRequired(true));
  return command.toJSON();
};

export const invoke = async (interaction: ChatInputCommandInteraction) => {
  await interaction.deferReply({ ephemeral: true });

  const username = interaction.user.username;
  const who = { userId: interaction.user.id, username };
  const licenseNumber = normalizeLicence(interaction.options.getString('numero_licence'));
  const { year } = getParisDate();
  const currentRole = interaction.guild?.roles.cache.find(role => role.name === licenceRoleName(year));
  const nextRole = interaction.guild?.roles.cache.find(role => role.name === licenceRoleName(year + 1));

  console.log(`${interaction.user.displayName} (${username}) used /licence ${licenseNumber}`);

  if (!currentRole) {
    await interaction.editReply(`Le rôle ${licenceRoleName(year)} n'existe pas.`);
    return;
  }

  const member = interaction.member as GuildMember;

  // Nothing to gain: answer without querying the database or FFVL
  if (member.roles.cache.has(currentRole.id) && (!nextRole || member.roles.cache.has(nextRole.id))) {
    await interaction.editReply(`Tu as déjà le rôle **${currentRole}** :wink:`);
    return;
  }

  let db: sqlite3.Database | undefined;
  try {
    db = await openDb();
    // Licence number already used by someone else, this year or next
    const licenseTaken = await findTakenByOther(db, licenseNumber, [year, year + 1], who);
    if (licenseTaken) {
      await interaction.editReply(`La licence **${licenseNumber}** est déjà associée à un autre utilisateur pour l'année ${licenseTaken.year}. En cas de problème, tu peux contacter un admin.`);
      return;
    }

    // Discord account already linked to another licence this year (the same licence may continue, to add next year)
    const alreadyActivated = await findActivated(db, year, who);
    if (alreadyActivated && normalizeLicence(alreadyActivated.license_number) !== licenseNumber) {
      await interaction.editReply(`Ton compte Discord est déjà associé à la licence **${alreadyActivated.license_number}**. En cas de problème, tu peux contacter un admin (ceux qui ont un pseudo couleur rouge).`);
      return;
    }

    let ffvlAnswer: FfvlAnswer;
    try {
      ffvlAnswer = await checkLicence(licenseNumber);
    } catch (err) {
      console.error(`FFVL check failed for ${username}:`, err.message);
      await interaction.editReply('La vérification auprès de la FFVL est indisponible pour le moment, réessaie plus tard.');
      return;
    }
    console.log(`FFVL answer for ${licenseNumber}: ${ffvlAnswer}`);

    const years = yearsToGrant(ffvlAnswer, year, !!nextRole);
    if (years.length === 0) {
      console.log(`License not found ${username}`);
      await interaction.editReply({ content: failureMessage(year) });
      return;
    }

    const addedRoles: string[] = [];
    for (const grantedYear of years) {
      const role = grantedYear === year ? currentRole : nextRole;
      if (!member.roles.cache.has(role.id)) {
        await member.roles.add(role);
        addedRoles.push(role.name);
      }
      await insertLicence(db, who, licenseNumber, grantedYear);
    }

    if (addedRoles.length > 0) {
      console.log(`License activated for ${username}: ${addedRoles.join(', ')}`);
      await interaction.editReply({ content: successMessage(interaction, addedRoles) });
    } else if (ffvlAnswer === 1 && nextRole) {
      await interaction.editReply(`Tu as déjà le rôle **${currentRole}**. Si tu viens de renouveler pour ${year + 1}, la FFVL ne l'indique pas encore : réessaie dans quelques jours.`);
    } else {
      await interaction.editReply(`Tu as déjà le rôle **${currentRole}** :wink:`);
    }
  } catch (err) {
    console.error(`/licence failed for ${username}:`, err);
    await interaction.editReply('Une erreur est survenue, réessaie plus tard ou contacte un admin.').catch(() => {});
  } finally {
    db?.close();
  }
};

const successMessage = (interaction: ChatInputCommandInteraction, roleNames: string[]) => {
  const guideChannel = interaction.guild?.channels.cache.find(channel => channel.name === process.env.CHANNEL_GUIDE_DISCORD);
  const guideRef = guideChannel ? `<#${guideChannel.id}>` : '#📋guide-discord';
  const roles = roleNames.map(name => `**${name}**`).join(' et ');
  return `
:white_check_mark: Bien joué, ton numéro de licence a bien été activé :partying_face:
Tu as désormais ${roleNames.length > 1 ? 'les rôles' : 'le rôle'} ${roles} et tu as accès à tous les salons :duck:
Pour t'aider à t'y retrouver dans le discord, on te recommande de lire ce petit guide ${guideRef}
  `;
};

const failureMessage = (year: number) => {
  return `
Une erreur est survenue avec ce numéro de licence :thinking:
Soit ce numéro de licence n'existe pas à la FFVL
Soit le numéro existe mais la cotisation au Duck n'a pas été enregistrée pour l'année ${year}
En cas de problème, tu peux contacter un admin.
  `;
};
