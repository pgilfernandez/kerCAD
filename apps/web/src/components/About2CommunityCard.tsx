import Image from "next/image";

type About2CommunityCardProps = {
  logo: string;
  name: string;
  location: string;
  href?: string;
};

export function About2CommunityCard({ logo, name, location, href }: About2CommunityCardProps) {
  const content = <>
    <span className="about2-community-logo"><Image src={logo} alt="" width={160} height={140} unoptimized /></span>
    <h3>{name}</h3>
    <p>({location})</p>
  </>;
  return href
    ? <a className="about2-community-card" href={href} target="_blank" rel="noopener noreferrer">{content}</a>
    : <article className="about2-community-card">{content}</article>;
}
