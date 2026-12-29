-- AlterTable
ALTER TABLE "Schedule" ADD COLUMN     "unscheduledTasks" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "warnings" JSONB NOT NULL DEFAULT '[]';

-- AlterTable
ALTER TABLE "UserPreference" ADD COLUMN     "weeklyAvailability" JSONB NOT NULL DEFAULT '[]';
